// Sourcecheck: a live pane of Claude's WebSearch / WebFetch calls.
//
// Observation only: every hook passes the engine's result on untouched and
// fails open (`.catch` -> `next(e)`, bookkeeping in try/catch). A page Claude
// read shows from Claude Code's record (the text WebFetch handed it). A page
// it did not read (a search hit, a link) is fetched as HTML, one GET through
// `$.http.fetch`, when the person opens it, and turned into Markdown. Pictures
// are off unless the person turns them on (/sourcecheck-images, after reading
// what it means); then each comes through the wsrv.nl proxy (lib/proxy),
// never from its own site. No icon or script is fetched; no program runs.
// Parsing never runs inside `tool.call`: it starts from a press or a timer.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

import type { ImageDoc, ModelSaw, Live, Nav, NavPage, NavStep, PageImages, ReaderDoc, ReaderParagraph } from '../types'
import { detectImageMode } from '../lib/terminal'
import { fetchPicture, MAX_PICTURES_SHOWN, pool, PROXY_NAME, PROXY_NOTICE } from '../lib/proxy'
import { fitImageBudget, imagesIn } from '../lib/image-budget'
import { parseSearch } from '../lib/parse-search'
import { MAX_HTML_BYTES, textToReadable, toReadable, type Readable } from '../lib/readable'
import { readableFromFetch } from '../lib/page-text'
import { loadIndex, loadTrace, migrateOldTraces, saveTrace, type IndexEntry } from '../lib/storage'
import {
  fetchRefFor,
  finishItem,
  newTrace,
  settlePending,
  startItem,
  statusLine,
  TRACED_TOOLS,
  type Trace,
  type TracedTool,
  type TraceItem,
} from '../lib/trace'
import { normalizeUrl, refusedUrl } from '../lib/urls'
import { DetailView, PageView } from '../views/detail'
import { addressOf, SCROLL_PIN, stripWindow, viewRows, withFixedChrome, type Address, type ChromeProps, type Tab } from '../views/chrome'
import { cutToWindow, measure, type Measured } from '../lib/measure'
import { bibliography, bibliographyFile, sourcesOf, type BibFormat } from '../lib/bibliography'
import { shortUrl, titleFor } from '../lib/tree'
import { HistoryView } from '../views/history'
import { ListView } from '../views/list'
import { plural } from '../lib/text'

type $ = EngineInterface

const PANE = 'sourcecheck'
const TITLE = 'Sourcecheck'
/** Asked for as wide as the dock goes: the engine caps a docked pane at 45% of the terminal. */
const PANE_COLUMNS = 1000
const MAX_PARAGRAPHS = 600
const FETCH_TIMEOUT_MS = 10_000
const MIN_READABLE_CHARS = 200

const traceAtom = atom({ plugin: 'sourcecheck', key: 'trace' } as const, newTrace('', '', 0), { shape: 'trace-1' })
const viewedAtom = atom({ plugin: 'sourcecheck', key: 'viewed' } as const, null, { shape: 'trace-1' })
const navAtom = atom({ plugin: 'sourcecheck', key: 'nav' } as const, { screen: 'list', source: 'live' } as Nav, {
  shape: 'nav-3',
})
const liveAtom = atom(
  { plugin: 'sourcecheck', key: 'live' } as const,
  { isRunning: false, turns: {}, hasAutoOpened: false, hasToasted: false, isFollowing: true } as Live,
  { shape: 'live-2' },
)
const readerAtom = atom({ plugin: 'sourcecheck', key: 'reader' } as const, null, { shape: 'reader-2' })
const scrollAtom = atom({ plugin: 'sourcecheck', key: 'scroll' } as const, 0)
const imagesAtom = atom({ plugin: 'sourcecheck', key: 'images' } as const, null, { shape: 'images-3' })
/** The person's choice to show pictures through the proxy, kept across sessions. */
const IMAGES_KEY = 'images-via-proxy-v1'
/** What the model read from one call: a value of its own per row, so a drawing reads only the one it shows. */
async function getSaw($: $, traceId: string, rowId: string): Promise<ModelSaw | null> {
  const { value } = await $.state.get({ plugin: 'sourcecheck', key: 'modelSawItem', id: `${traceId}:${rowId}` })
  return value ?? null
}
async function setSaw($: $, traceId: string, rowId: string, saw: ModelSaw): Promise<void> {
  await $.state.set({ plugin: 'sourcecheck', key: 'modelSawItem', id: `${traceId}:${rowId}` }, saw)
}
/** What the model read is kept up to this many characters a call (the length is kept whole). */
const MODEL_TEXT_MAX = 60_000
const historyAtom = atom({ plugin: 'sourcecheck', key: 'history' } as const, [] as IndexEntry[], { shape: 'index-1' })
const tickAtom = atom({ plugin: 'sourcecheck', key: 'tick' } as const, 0)

const isTraced = (tool: string): tool is TracedTool => (TRACED_TOOLS as readonly string[]).includes(tool)

async function refreshStatus($: $): Promise<void> {
  try {
    $.ui.status(statusLine(await read($, traceAtom)))
  } catch {
    // display only
  }
}

async function persist($: $): Promise<void> {
  try {
    const trace = await read($, traceAtom)
    if (trace.items.length === 0 || trace.id === '') return
    const saws: Record<string, ModelSaw> = {}
    for (const item of trace.items) {
      const saw = await getSaw($, trace.id, item.id)
      if (saw) saws[item.id] = saw
    }
    const index = await saveTrace($, trace, saws)
    await update($, historyAtom, () => index)
  } catch (error) {
    $.ui.log(`sourcecheck: could not save the trail: ${String(error)}`, { to: 'debug' })
  }
}

async function freshTrace($: $): Promise<Trace> {
  const now = await $.clock.now()
  const sessionId = await $.session.id()
  return newTrace(`${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, sessionId, now)
}

/** Opens the pane on the first traced call; a narrow terminal gets one toast instead. */
async function autoOpen($: $): Promise<void> {
  const live = await read($, liveAtom)
  if (live.hasAutoOpened) return
  await update($, liveAtom, l => ({ ...l, hasAutoOpened: true }))
  const panes = await $.ui.panes()
  if (panes.some(p => p.id === PANE && p.isPlaced)) return
  const opened = await $.ui.open({ id: PANE, title: TITLE, columns: PANE_COLUMNS })
  if (!opened.isPlaced) {
    const now = await read($, liveAtom)
    if (!now.hasToasted) {
      await update($, liveAtom, l => ({ ...l, hasToasted: true }))
      $.ui.toast('Sourcecheck: open it with /sourcecheck', { timeoutMs: 6000 })
    }
  }
}

// ---------------------------------------------------------------- reader
// The page as Claude read it: the text WebFetch handed the model, from Claude
// Code's own record (lib/page-text). The pane never fetches a page, a picture
// or an icon itself: it has no network of its own.

function toParagraphs(readable: Readable): { paragraphs: ReaderParagraph[]; isCut: boolean } {
  const blocks = readable.blocks.slice(0, MAX_PARAGRAPHS)
  const paragraphs = blocks.map((block): ReaderParagraph => {
    const sentences = [{ text: block.text, isHit: false }]
    if (block.kind === 'pre') return { kind: 'pre', sentences, lang: block.lang, isQuote: block.isQuote }
    if (block.kind === 'img') return { kind: 'img', sentences, src: block.src }
    return { kind: block.kind, sentences, md: block.md, isRow: block.isRow, isHeaderRow: block.isHeaderRow, depth: block.depth, isQuote: block.isQuote }
  })
  return { paragraphs, isCut: readable.blocks.length > MAX_PARAGRAPHS }
}

/** The reader key of what a nav shows: a row id, or `url:<url>` for a page opened in the pane. */
function keyOf(nav: Pick<Nav, 'screen' | 'itemId' | 'page'>): string | undefined {
  if (nav.screen === 'detail') return nav.itemId
  if (nav.screen === 'page' && nav.page) return `url:${nav.page.url}`
  return undefined
}

/** Whether the pane shows this key right now. */
async function isShowing($: $, key: string): Promise<boolean> {
  return keyOf(await read($, navAtom)) === key
}

async function readTrace($: $, source: 'live' | 'saved'): Promise<Trace | null> {
  return source === 'live' ? read($, traceAtom) : read($, viewedAtom)
}

/** The reader doc of a page: from Claude Code's record (what Claude read), or fetched by the pane. */
function docOf(key: string, url: string, readable: Readable, origin: 'record' | 'pane'): ReaderDoc {
  if (readable.textLength < MIN_READABLE_CHARS && !readable.isMedia) {
    return { itemId: key, url, status: 'empty', origin, title: readable.title || undefined, paragraphs: [], hits: 0, isCut: false }
  }
  const { paragraphs, isCut } = toParagraphs(readable)
  return { itemId: key, url, status: 'ok', origin, title: readable.title || undefined, paragraphs, hits: 0, isCut }
}

// Pages the pane fetched: URL -> reader text, LRU, in memory only (a reload empties it).
const CACHE_SIZE = 30
const fetchedPages = new Map<string, Readable>()
function cachePut(key: string, value: Readable): void {
  fetchedPages.delete(key)
  fetchedPages.set(key, value)
  while (fetchedPages.size > CACHE_SIZE) {
    const oldest = fetchedPages.keys().next().value
    if (oldest === undefined) break
    fetchedPages.delete(oldest)
  }
}

/**
 * A page's HTML in one GET through the host (`$.http.fetch`, text only), made
 * reader text. Public addresses only (lib/urls `refusedUrl`); 10 s at most;
 * no picture, icon or script it names is fetched.
 *
 * Size: `$.http.fetch` reads the whole body before it answers and cannot be
 * stopped, so the request itself asks for little: the first 2 MB alone
 * (`Range`), uncompressed (`Accept-Encoding: identity`, so a small gzip
 * cannot expand to gigabytes). A server that ignores both can still send
 * more; only the engine could cut it off.
 */
async function fetchPage($: $, url: string): Promise<Readable> {
  const refused = refusedUrl(url)
  if (refused) throw new Error(refused)
  let timer: { cancel: () => void } | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = $.clock.after(FETCH_TIMEOUT_MS, () => reject(new Error('timed out (10 s)')))
  })
  try {
    const response = await Promise.race([
      $.http.fetch(url, {
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; sourcecheck/0.1; +reader-mode)',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
          range: `bytes=0-${MAX_HTML_BYTES - 1}`,
          'accept-encoding': 'identity',
        },
      }),
      timeout,
    ])
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const body = response.text.length > MAX_HTML_BYTES ? response.text.slice(0, MAX_HTML_BYTES) : response.text
    const type = response.headers['content-type'] ?? ''
    if (/html|xml/i.test(type) || /^\s*</.test(body.slice(0, 200))) return toReadable(body, url)
    if (/^text\/|markdown/i.test(type) || type === '') return textToReadable(body)
    throw new Error(`not a page (${type})`)
  } finally {
    timer?.cancel()
  }
}

/** Fetches a page (or takes it from the cache) and shows it under `key`. */
async function showFetched($: $, key: string, url: string, force: boolean): Promise<void> {
  const cacheKey = normalizeUrl(url)
  let readable = force ? undefined : fetchedPages.get(cacheKey)
  if (!readable) {
    await showDoc($, { itemId: key, url, status: 'loading', origin: 'pane', paragraphs: [], hits: 0, isCut: false })
    try {
      readable = await fetchPage($, url)
      cachePut(cacheKey, readable)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return showDoc($, { itemId: key, url, status: 'error', origin: 'pane', error: message, paragraphs: [], hits: 0, isCut: false })
    }
  }
  await showDoc($, docOf(key, url, readable, 'pane'))
}

/** Writes a reader doc under `key`, only while the pane still shows that key (live follow may have moved on). */
async function showDoc($: $, doc: ReaderDoc): Promise<void> {
  if (!(await isShowing($, doc.itemId))) return
  await update($, readerAtom, () => doc)
  if (doc.status === 'ok' && doc.paragraphs.some(p => p.kind === 'img')) $.clock.after(0, () => void loadImages($, doc).catch(() => undefined))
}

// ---------------------------------------------------------------- pictures (off unless turned on)
// State keeps each picture's status and size; the pixels (and a pixel
// terminal's PNG bytes) stay in this module and are joined in while drawing.

const pictureCache = new Map<string, ImageDoc>()
const PICTURE_CACHE = 60
/** The newest pictures whose PNG bytes (up to ~2 MiB each, for a pixel terminal) are kept; older ones keep their thumbnail and are asked for again. */
const PICTURE_BYTES_KEPT = 12
function picturePut(src: string, doc: ImageDoc): void {
  pictureCache.delete(src)
  pictureCache.set(src, doc)
  while (pictureCache.size > PICTURE_CACHE) {
    const oldest = pictureCache.keys().next().value
    if (oldest === undefined) break
    pictureCache.delete(oldest)
  }
  let older = pictureCache.size - PICTURE_BYTES_KEPT
  for (const [key, held] of pictureCache) {
    if (older-- <= 0) break
    if (held.pixels?.base64 !== undefined) pictureCache.set(key, { ...held, pixels: { ...held.pixels, base64: undefined } })
  }
}
/** A picture as state keeps it: no pixels, no bytes. */
const lean = (doc: ImageDoc): ImageDoc => {
  const { rgb: _rgb, pixels, ...rest } = doc
  return pixels ? { ...rest, pixels: { format: pixels.format, width: pixels.width, height: pixels.height } } : rest
}

/** Loads the pictures of the page shown (at most MAX_PICTURES_SHOWN, three at a time), only while pictures are on. */
async function loadImages($: $, doc: ReaderDoc): Promise<void> {
  const live = await read($, liveAtom)
  if (!live.imagesOn) return
  const mode = live.imageMode ?? 'blocks'
  const key = doc.itemId
  const srcs = [...new Set(doc.paragraphs.filter(p => p.kind === 'img' && p.src).map(p => p.src ?? ''))]
  const isReady = (d: ImageDoc | undefined) => d !== undefined && (d.status !== 'ok' || mode !== 'pixels' || d.pixels?.base64 !== undefined)
  const items: Record<string, ImageDoc> = {}
  srcs.forEach((src, i) => {
    const cached = pictureCache.get(src)
    items[src] = cached && isReady(cached) ? lean(cached) : i < MAX_PICTURES_SHOWN ? { status: 'loading' } : { status: 'skipped' }
  })
  await update($, imagesAtom, (): PageImages => ({ key, items }))
  const todo = srcs.slice(0, MAX_PICTURES_SHOWN).filter(src => !isReady(pictureCache.get(src)))
  await pool(todo, 3, async src => {
    const got = await fetchPicture($, src, mode)
    const picture: ImageDoc = 'thumb' in got ? { status: 'ok', ...got.thumb, pixels: got.pixels } : { status: 'error', error: got.error }
    picturePut(src, picture)
    if (!(await isShowing($, key)) || !(await read($, liveAtom)).imagesOn) return
    await update($, imagesAtom, now => (now && now.key === key ? { key, items: { ...now.items, [src]: lean(picture) } } : now))
  })
}

/** The shown page's pictures with their pixels joined in; one this module lost (a reload) reads as not loaded. */
function withPixels(images: PageImages | null): PageImages | null {
  if (!images) return null
  const items: Record<string, ImageDoc> = {}
  for (const [src, doc] of Object.entries(images.items)) {
    const cached = pictureCache.get(src)
    items[src] = doc.status === 'ok' ? (cached?.rgb ? { ...doc, rgb: cached.rgb, pixels: cached.pixels ?? doc.pixels } : { status: 'skipped' }) : doc
  }
  return { key: images.key, items }
}

/** What a page's pictures show, in a few characters: each one's state and size. */
const imagesStamp = (images: PageImages | null): string =>
  images ? `${images.key}:${Object.values(images.items).map(d => `${d.status[0]}${d.width ?? ''}.${d.pixels?.base64 ? 1 : 0}`).join(',')}` : '-'

const held = (key: string, url: string, why: string): ReaderDoc => ({ itemId: key, url, status: 'held', error: why, paragraphs: [], hits: 0, isCut: false })

/** Why a fetch row has no page to show, or undefined when its record may hold one. */
function heldReason(item: TraceItem): string | undefined {
  if (item.status === 'pending') return "⏳ Claude is reading… The page shows here once WebFetch hands Claude its text."
  if (item.status === 'denied') return 'This WebFetch call was refused: Claude read no page, so there is none to show.'
  if (item.status === 'error' && item.httpCode === undefined) return 'WebFetch did not reach the page: Claude read an error message (✎ above), not the page.'
  return undefined
}


/** The page text in a fetch row's record, as reader blocks. */
async function readableOf($: $, traceId: string, item: TraceItem): Promise<Readable | undefined> {
  const saw = await getSaw($, traceId, item.id)
  return saw ? readableFromFetch(saw.text, item.finalUrl ?? item.url) : undefined
}

/**
 * The reader view of a fetch row: the page text WebFetch handed Claude; when
 * the record holds none (a summary alone), the page fetched by the pane. A
 * call still waiting on its prompt, or refused, is never fetched.
 */
async function loadReader($: $, source: 'live' | 'saved', itemId: string, force = false): Promise<void> {
  const trace = await readTrace($, source)
  const item = trace?.items.find(i => i.id === itemId)
  if (!trace || !item || item.kind !== 'fetch' || !item.url) return
  const url = item.url
  const why = heldReason(item)
  if (why) return showDoc($, held(itemId, url, why))
  const readable = await readableOf($, trace.id, item)
  if (!readable) return showFetched($, itemId, item.finalUrl ?? url, force)
  const title = readable.title
  if (title && source === 'live') {
    await update($, traceAtom, t => ({ ...t, items: t.items.map(i => (i.id === itemId && !i.pageTitle ? { ...i, pageTitle: title.slice(0, 200) } : i)) }))
  }
  await showDoc($, docOf(itemId, url, readable, 'record'))
}

/**
 * A page the person opened in the pane (a search hit, a link): what a WebFetch
 * of this trail read of it, else the page fetched by the pane (the person's
 * press is what fetches it).
 */
async function loadPage($: $, source: 'live' | 'saved', page: NavPage, force = false): Promise<void> {
  const key = `url:${page.url}`
  const trace = await readTrace($, source)
  if (!trace) return
  const want = normalizeUrl(page.url)
  const item = [...trace.items]
    .reverse()
    .find(i => i.kind === 'fetch' && !heldReason(i) && [i.url, i.finalUrl].some(u => u !== undefined && normalizeUrl(u) === want))
  const readable = item ? await readableOf($, trace.id, item) : undefined
  if (readable) return showDoc($, docOf(key, page.url, readable, 'record'))
  await showFetched($, key, page.url, force)
}

/** Shows the page once its WebFetch call has answered. */
async function openWhenAnswered($: $, itemId: string): Promise<void> {
  if (!(await isShowing($, itemId))) return
  await loadReader($, 'live', itemId)
}

// ---------------------------------------------------------------- scrolling
// The pane scrolls its own content under a fixed chrome: the engine's window
// is pinned (SCROLL_PIN); the person's wheel and keys arrive as `ui.scroll`
// and move `scroll` instead. Each draw measures the content, for where
// scrolling ends and where keyed parts (highlights) are.

const menuOf = (live: Live) => ({ isOpen: live.isTabMenuOpen === true })

/** The last view built, by what it shows: a redraw that changes only the scroll reuses it. */
let viewMemo: { sig: string; view: unknown; measured: Measured } | undefined

/** What a reader doc shows, in a few characters: its row, state, size and marks. */
const readerStamp = (doc: ReaderDoc | null): string =>
  doc ? `${doc.itemId}:${doc.status}:${doc.paragraphs.length}:${doc.hits}:${doc.isCut}:${doc.title ?? ''}` : '-'

/** The last drawing's layout: content rows, window rows, keyed Boxes' rows. */
let layout = { rows: 0, view: 10, keys: new Map<string, number>() }

async function setScroll($: $, top: number): Promise<void> {
  const max = Math.max(0, layout.rows - layout.view)
  const next = Math.max(0, Math.min(max, Math.round(top)))
  await update($, scrollAtom, now => (now === next ? now : next))
}

/** Brings a keyed part a third of the way down the window; waits a draw or two for it to appear. */
async function scrollToKey($: $, key: string, tries = 6): Promise<void> {
  const row = layout.keys.get(key)
  if (row === undefined) {
    if (tries > 0) $.clock.after(120, () => void scrollToKey($, key, tries - 1).catch(() => undefined))
    return
  }
  await setScroll($, row - Math.floor(layout.view / 3))
}

let isPinning = false
/** Puts the engine's window back on the pinned row (it starts at 0, and a resize may move it). */
function pinWindow($: $): void {
  if (isPinning) return
  isPinning = true
  $.clock.after(0, () => {
    void $.ui
      .scroll({ in: PANE, to: { key: 'chrome' }, block: 'start' })
      .catch(() => undefined)
      .finally(() => {
        isPinning = false
      })
  })
}

/** Where `n` (next mark) is: the reader doc it walks, and the mark it showed last. */
let hitCursor = { key: '', index: 0 }

/** `n`: scrolls to the next marked paragraph of the page shown, wrapping around. */
async function nextHit($: $): Promise<void> {
  const doc = await read($, readerAtom)
  if (!doc) return
  const count = doc.paragraphs.filter(para => para.sentences.some(s => s.isHit)).length
  if (count === 0) return
  const index = hitCursor.key === doc.itemId ? (hitCursor.index + 1) % count : count > 1 ? 1 : 0
  hitCursor = { key: doc.itemId, index }
  await scrollToKey($, `hit-${index}`)
}

/** Starts a page detail: the page text from the row's record. */
function openPage($: $, source: 'live' | 'saved', itemId: string): void {
  $.clock.after(0, () => void loadReader($, source, itemId).catch(() => undefined))
}

/** Starts a page the person opened in the pane: what Claude read of it, if anything. */
function openUrlPage($: $, source: 'live' | 'saved', page: NavPage, force = false): void {
  $.clock.after(0, () => void loadPage($, source, page, force).catch(() => undefined))
}

const MAX_BACK = 20
const MAX_TABS = 12

const stepOf = (nav: Nav): NavStep | undefined =>
  nav.screen === 'list' || nav.screen === 'detail' || nav.screen === 'page' ? { screen: nav.screen, itemId: nav.itemId, page: nav.page } : undefined

/** A step's identity: its row, or its URL; the tree is "list". */
const stepKey = (step: Pick<NavStep, 'screen' | 'itemId' | 'page'>): string =>
  step.screen === 'detail' ? `item:${step.itemId}` : step.screen === 'page' ? `url:${step.page?.url}` : 'list'

/** The tabs with `step` in them: a row or page visited gets a tab, newest last; the tree is implicit. */
function withTab(tabs: readonly NavStep[] | undefined, step: NavStep | undefined): NavStep[] {
  const list = [...(tabs ?? [])]
  if (!step || step.screen === 'list') return list
  const key = stepKey(step)
  if (list.some(t => stepKey(t) === key)) return list
  return [...list, step].slice(-MAX_TABS)
}

/** Replaces the nav, keeping tabs, back and forward unless the source changes or `next` says otherwise. */
async function setNav($: $, next: Nav): Promise<void> {
  await update($, navAtom, (now): Nav =>
    now.source === next.source
      ? { back: now.back, forward: now.forward, ...next, tabs: withTab(next.tabs ?? now.tabs, stepOf(next)) }
      : next,
  )
}

/** Loads what a step shows. */
function loadStep($: $, source: 'live' | 'saved', step: NavStep): void {
  if (step.screen === 'detail' && step.itemId) openPage($, source, step.itemId)
  if (step.screen === 'page' && step.page) openUrlPage($, source, step.page)
}

/** After a move, the tab strip follows the active tab again (a scroll of the person's lasts until then). */
async function followTabs($: $): Promise<void> {
  await update($, liveAtom, l => (l.tabScrolledAt === undefined ? l : { ...l, tabScrolledAt: undefined }))
}

/** Goes to `next`, remembering where the pane was so `b` returns there; a new step clears forward. */
async function navigate($: $, next: Omit<Nav, 'back' | 'forward' | 'tabs'>, remember: boolean): Promise<void> {
  await followTabs($)
  await update($, navAtom, (now): Nav => {
    const step = stepOf(now)
    const sameSource = now.source === next.source
    const back = remember && step && sameSource ? [...(now.back ?? []), step].slice(-MAX_BACK) : []
    const tabs = withTab(sameSource ? now.tabs : [], stepOf(next as Nav))
    return { ...next, back, forward: [], tabs }
  })
  await setScroll($, 0)
}

/** `b`: one step back (the current step goes on the forward stack); the tree, or the history list for a saved trace, when there is none. */
async function goBack($: $): Promise<void> {
  await followTabs($)
  const now = await read($, navAtom)
  const back = [...(now.back ?? [])]
  const step = back.pop()
  if (!step && now.screen === 'list') {
    if (now.source === 'saved') await update($, navAtom, (): Nav => ({ screen: 'history', source: 'live' }))
    return
  }
  const here = stepOf(now)
  const forward = here ? [...(now.forward ?? []), here].slice(-MAX_BACK) : now.forward
  const target: NavStep = step ?? { screen: 'list' }
  await update($, navAtom, (): Nav => ({ ...target, source: now.source, back, forward, tabs: now.tabs }))
  await setScroll($, 0)
  loadStep($, now.source, target)
}

/** `f`: undoes a `b`. */
async function goForward($: $): Promise<void> {
  await followTabs($)
  const now = await read($, navAtom)
  const forward = [...(now.forward ?? [])]
  const step = forward.pop()
  if (!step) return
  const here = stepOf(now)
  const back = here ? [...(now.back ?? []), here].slice(-MAX_BACK) : now.back
  await update($, navAtom, (): Nav => ({ ...step, source: now.source, back, forward, tabs: now.tabs }))
  await setScroll($, 0)
  loadStep($, now.source, step)
}

/** The tab a nav lights: its own step (none on the history list). */
function activeKeyOf(nav: Nav): string {
  if (nav.screen === 'history') return ''
  return stepKey(nav as NavStep)
}

export type TabClose = 'one' | 'others' | 'right' | 'left' | 'all'

/** Which tabs stay when closing `which` around the tab `key` (the tree's tab never closes). */
export function tabsAfterClose(tabs: readonly NavStep[], which: TabClose, key: string): NavStep[] {
  const at = tabs.findIndex(t => stepKey(t) === key)
  switch (which) {
    case 'one':
      return tabs.filter(t => stepKey(t) !== key)
    case 'others':
      return at >= 0 ? [tabs[at]!] : []
    case 'right':
      return at >= 0 ? tabs.slice(0, at + 1) : []
    case 'left':
      return at >= 0 ? tabs.slice(at) : [...tabs]
    case 'all':
      return []
  }
}

/** Closes tabs; when the one shown goes, the tab before it (or the tree) shows. */
async function closeTabs($: $, which: TabClose, key?: string): Promise<void> {
  await followTabs($)
  const now = await read($, navAtom)
  const tabs = now.tabs ?? []
  const target = key ?? activeKeyOf(now)
  const keep = tabsAfterClose(tabs, which, target)
  const kept = new Set(keep.map(stepKey))
  const isGone = (t: NavStep) => t.screen !== 'list' && !kept.has(stepKey(t))
  const active = activeKeyOf(now)
  const isActiveGone = active !== 'list' && active !== '' && !kept.has(active)
  await update($, liveAtom, l => ({ ...l, isTabMenuOpen: false }))
  if (!isActiveGone) {
    await update($, navAtom, (n): Nav => ({ ...n, tabs: keep, back: (n.back ?? []).filter(t => !isGone(t)), forward: (n.forward ?? []).filter(t => !isGone(t)) }))
    return
  }
  const at = tabs.findIndex(t => stepKey(t) === active)
  const next: NavStep = (which === 'one' ? keep[Math.max(0, at - 1)] : undefined) ?? { screen: 'list' }
  const back = (now.back ?? []).filter(t => !isGone(t) && stepKey(t) !== active)
  await update($, navAtom, (): Nav => ({ ...next, source: now.source, back, forward: [], tabs: keep }))
  await setScroll($, 0)
  loadStep($, now.source, next)
}

/** `r`: shows the page again: from its record, or fetched again past the cache. */
async function reload($: $): Promise<void> {
  const now = await read($, navAtom)
  if (now.screen === 'detail' && now.itemId) {
    const itemId = now.itemId
    $.clock.after(0, () => void loadReader($, now.source, itemId, true).catch(() => undefined))
  } else if (now.screen === 'page' && now.page) openUrlPage($, now.source, now.page, true)
}

/** Live follow: the pane goes where Claude is (a page being read, or the tree while it searches). */
async function follow($: $, item: { id: string; kind: 'search' | 'fetch' }): Promise<void> {
  const live = await read($, liveAtom)
  if (!live.isFollowing) return
  const nav = await read($, navAtom)
  // Browsing history, or reading a page the person opened: leave it.
  if (nav.source !== 'live' || nav.screen === 'history' || nav.screen === 'page') return
  if (item.kind === 'fetch') {
    await navigate($, { screen: 'detail', source: 'live', itemId: item.id }, false)
    openPage($, 'live', item.id)
  } else if (nav.screen !== 'list') {
    await setNav($, { screen: 'list', source: 'live' })
  }
}

// ---------------------------------------------------------------- bookkeeping off the call's path

/** One write at a time, in the order booked: a call's end never lands before its start. */
let queue: Promise<unknown> = Promise.resolve()
function queued<T>(work: () => Promise<T>): Promise<T | undefined> {
  const run = queue.then(work).catch(() => undefined)
  queue = run
  return run
}

/** Session-clock time for a Date.now() reading: the offset is learnt once from $.clock. */
let clockSkew: number | undefined
async function sessionTime($: $, at: number): Promise<number> {
  if (clockSkew === undefined) clockSkew = (await $.clock.now()) - Date.now()
  return at + clockSkew
}

type CallStartArgs = { tool: TracedTool; toolUseId?: string; agentId?: string; query?: string; url?: string; prompt?: string }

/** A traced call began: its pending row, the status line, the pane opened and following. */
async function recordStart($: $, call: CallStartArgs, at: number): Promise<string | undefined> {
  const now = await sessionTime($, at)
  const live = await read($, liveAtom)
  let id: string | undefined
  await update($, traceAtom, t => {
    const started = startItem(t, { ...call, turnId: live.turns[call.agentId ?? 'main'], now })
    id = started.id
    return started.trace
  })
  void refreshStatus($)
  void autoOpen($).catch(() => undefined)
  if (id !== undefined) void follow($, { id, kind: call.tool === 'WebSearch' ? 'search' : 'fetch' }).catch(() => undefined)
  return id
}

/** A traced call answered: what the model read, the tool's own record, the row finished. */
async function recordFinish($: $, rowId: string, tool: string, result: ToolCallResult, at: number): Promise<void> {
  const now = await sessionTime($, at)
  // What the model reads from this call, word for word: the result's text as Claude Code hands it on
  // (a refusal's reason, an error's text). The kind comes from the tool's own record, not a guess.
  const record = (result.result ?? {}) as { pageText?: unknown; result?: unknown; code?: unknown; url?: unknown; codeText?: unknown; bytes?: unknown; durationMs?: unknown }
  const seen = result.deny !== undefined ? result.deny : (result.text ?? '')
  const saw: ModelSaw = {
    text: seen.length > MODEL_TEXT_MAX ? seen.slice(0, MODEL_TEXT_MAX) : seen,
    length: seen.length,
    kind: result.deny !== undefined || result.isError ? 'error' : tool === 'WebSearch' ? 'search' : record.pageText === true || seen.includes('<fetched-web-content>') ? 'page' : 'extract',
  }
  const traceId = (await read($, traceAtom)).id
  await setSaw($, traceId, rowId, saw)
  await update($, traceAtom, t => {
    const base = { now, modelChars: saw.length, modelKind: saw.kind }
    if (result.deny !== undefined) return finishItem(t, rowId, { ...base, status: 'denied', error: result.deny })
    if (result.isError) return finishItem(t, rowId, { ...base, status: 'error', error: result.text ?? String(result.result ?? 'error') })
    if (tool === 'WebSearch') {
      const hits = parseSearch(result.result, result.text)
      return finishItem(t, rowId, { ...base, status: 'ok', results: hits, rawResult: hits === undefined ? (result.text ?? JSON.stringify(result.result ?? '')) : undefined })
    }
    const code = typeof record.code === 'number' ? record.code : undefined
    return finishItem(t, rowId, {
      ...base,
      status: code !== undefined && code >= 400 ? 'error' : 'ok',
      summary: typeof record.result === 'string' ? record.result : result.text,
      httpCode: code,
      codeText: typeof record.codeText === 'string' ? record.codeText : undefined,
      bytes: typeof record.bytes === 'number' ? record.bytes : undefined,
      fetchMs: typeof record.durationMs === 'number' ? record.durationMs : undefined,
      finalUrl: typeof record.url === 'string' ? record.url : undefined,
      url: typeof record.url === 'string' ? record.url : undefined,
      error: code !== undefined && code >= 400 ? `HTTP ${code}` : undefined,
    })
  })
  void refreshStatus($)
  if (tool === 'WebFetch') $.clock.after(0, () => void openWhenAnswered($, rowId).catch(() => undefined))
}

// ---------------------------------------------------------------- register

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    try {
      for (const command of [
        { name: 'sourcecheck', description: 'Open or close the Sourcecheck pane' },
        { name: 'sourcecheck-history', description: 'List saved research trails' },
        { name: 'sourcecheck-clear', description: "Reset this session's live research trail" },
        { name: 'sourcecheck-bib', description: "Write the research's bibliography to a file (md, bib or txt)", argumentHint: '[md|bib|txt]' },
        { name: 'sourcecheck-images', description: 'Show or hide pictures; shown pictures come through the wsrv.nl proxy', argumentHint: '[on|off]' },
      ]) {
        await $.command.register(command)
      }
      // A reload runs this again: keep this session's trace, start one for a new session.
      const sessionId = await $.session.id()
      const trace = await read($, traceAtom)
      if (trace.id === '' || trace.sessionId !== sessionId) {
        const fresh = await freshTrace($)
        await update($, traceAtom, () => fresh)
        await update($, liveAtom, () => ({ isRunning: false, turns: {}, hasAutoOpened: false, hasToasted: false, isFollowing: true }))
        await update($, navAtom, () => ({ screen: 'list', source: 'live' }))
      }
      // Traces saved before the rename (arastirma-izi) join the history, once.
      await migrateOldTraces($)
      // Pictures: off unless the person turned them on; drawn as real pixels where the terminal can.
      const imagesOn = (await $.store.get(IMAGES_KEY).catch(() => undefined)) === true
      const imageMode = await detectImageMode($).catch(() => 'blocks' as const)
      await update($, liveAtom, l => ({ ...l, imagesOn, imageMode }))
      const index = await loadIndex($)
      await update($, historyAtom, () => index)
      await refreshStatus($)
      // The elapsed clock: one redraw a second, only while something runs.
      $.clock.every(1000, () => {
        void (async () => {
          const live = await read($, liveAtom)
          const t = await read($, traceAtom)
          if (live.isRunning || t.items.some(i => i.status === 'pending')) {
            const now = await $.clock.now()
            await update($, tickAtom, () => now)
          }
        })().catch(() => undefined)
      })
    } catch (error) {
      $.ui.log(`sourcecheck: could not start: ${String(error)}`, { to: 'debug' })
    }
    return result
  })

  // ---- turns: which turn a call belongs to, running state.
  on('turn.start', async ($, e, next) => {
    try {
      const loop = e.agentId ?? 'main'
      await update($, liveAtom, l => ({
        ...l,
        isRunning: e.agentId === undefined ? true : l.isRunning,
        turns: { ...l.turns, [loop]: e.turnId },
      }))
    } catch {
      // observation only
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    try {
      // A call its loop ended without a result (cancelled, lost) must not read "reading…" forever.
      const ended = await $.clock.now()
      await update($, traceAtom, t => settlePending(t, ended, 'no result: the call never finished', e.agentId ?? 'main'))
      if (e.agentId === undefined) {
        const now = await $.clock.now()
        await update($, liveAtom, l => ({ ...l, isRunning: false }))
        await update($, traceAtom, t => {
          if (t.items.length === 0) return t
          return { ...t, endedAt: now }
        })
        await update($, tickAtom, () => now)
        const live = await read($, liveAtom)
        const nav = await read($, navAtom)
        if (live.isFollowing && nav.source === 'live' && nav.screen === 'detail') {
          await setNav($, { screen: 'list', source: 'live' })
        }
        await persist($)
      }
    } catch {
      // observation only
    }
    return result
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    // Turn ends already wrote the trace; this keeps only the last state, quickly.
    try {
      const now = await $.clock.now()
      await update($, traceAtom, t => settlePending(t, now, 'session ended'))
      await persist($)
    } catch {
      // nothing to do at exit
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // ---- the traced tools. One matcher; widen TRACED_TOOLS (and this list) for MCP search tools.
  //
  // The hook adds no wait to Claude's call: it books the row's start before `next(e)` and its end after,
  // on a queue it does not await, and returns the result the moment the tool gives it. The times are
  // taken here (Date.now(), no round trip) and set on the session clock when the queue writes them.
  on('tool.call', { tool: ['WebSearch', 'WebFetch'] }, async ($, e, next) => {
    let started: Promise<string | undefined> | undefined
    try {
      if (isTraced(e.tool)) {
        const args = e as { query?: unknown; url?: unknown; prompt?: unknown }
        const call = {
          tool: e.tool,
          toolUseId: e.tool_use_id,
          agentId: e.agentId,
          query: typeof args.query === 'string' ? args.query : undefined,
          url: typeof args.url === 'string' ? args.url : undefined,
          prompt: typeof args.prompt === 'string' ? args.prompt : undefined,
        }
        const at = Date.now()
        started = queued(() => recordStart($, call, at))
      }
    } catch {
      started = undefined
    }

    const result = await next(e)

    try {
      if (started) {
        const s = started
        const at = Date.now()
        const tool = e.tool
        void queued(async () => {
          const rowId = await s
          if (rowId !== undefined) await recordFinish($, rowId, tool, result, at)
        })
      }
    } catch {
      // observation only: the result goes on untouched
    }
    return result
  }).catch(($, e, next) => next(e))

  // ---- commands
  on('command.run', { command: 'sourcecheck' }, async $ => {
    const pane = (await $.ui.panes()).find(p => p.id === PANE)
    if (pane?.isPlaced) {
      await $.ui.close({ id: PANE })
      return { text: 'Sourcecheck pane closed.', isTextDisplayOnly: true }
    }
    const shown = await read($, navAtom)
    if (shown.screen === 'history') await setNav($, { screen: 'list', source: 'live' })
    const opened = await $.ui.open({ id: PANE, title: TITLE, columns: PANE_COLUMNS })
    return {
      text: opened.isPlaced ? 'Sourcecheck pane opened.' : `Sourcecheck pane could not open: ${opened.reason}`,
      isTextDisplayOnly: true,
    }
  }).catch(() => ({ text: 'Sourcecheck: the command failed.', isTextDisplayOnly: true as const }))

  on('command.run', { command: 'sourcecheck-history' }, async $ => {
    const index = await loadIndex($)
    await update($, historyAtom, () => index)
    await setNav($, { screen: 'history', source: 'live' })
    const opened = await $.ui.open({ id: PANE, title: TITLE, columns: PANE_COLUMNS })
    return {
      text: opened.isPlaced
        ? `Past trails are in the pane (${index.length}).`
        : `Sourcecheck pane could not open: ${opened.reason}`,
      isTextDisplayOnly: true,
    }
  }).catch(() => ({ text: 'Sourcecheck: the command failed.', isTextDisplayOnly: true as const }))

  // The sources as a bibliography, written next to the work: the trace open in the pane (a saved one too).
  on('command.run', { command: 'sourcecheck-bib' }, async ($, e) => {
    const asked = e.args.trim().toLowerCase().replace(/^\./, '')
    const format: BibFormat = asked === 'bib' || asked === 'bibtex' ? 'bib' : asked === 'txt' || asked === 'text' ? 'txt' : 'md'
    const nav = await read($, navAtom)
    const viewed = nav.source === 'saved' ? await read($, viewedAtom) : null
    const trace = viewed ?? (await read($, traceAtom))
    const count = sourcesOf(trace).length
    if (count === 0) return { text: 'The bibliography is empty: WebFetch read no pages in this trail.', isTextDisplayOnly: true as const }
    const now = await $.clock.now()
    const file = bibliographyFile(trace, format, now)
    await $.fs.write(file, bibliography(trace, format, now))
    return { text: `Bibliography written: ${file} (${plural(count, 'source')})`, isTextDisplayOnly: true as const }
  }).catch(() => ({ text: 'Sourcecheck: could not write the bibliography.', isTextDisplayOnly: true as const }))

  // Pictures: off by default. Turning them on says first, word for word, what the proxy sees.
  on('command.run', { command: 'sourcecheck-images' }, async ($, e) => {
    const asked = e.args.trim().toLowerCase()
    const live = await read($, liveAtom)
    const set = async (isOn: boolean) => {
      await $.store.set(IMAGES_KEY, isOn)
      await update($, liveAtom, l => ({ ...l, imagesOn: isOn }))
      if (!isOn) await update($, imagesAtom, () => null)
      // The page shown loads again, with or without its pictures.
      const nav = await read($, navAtom)
      loadStep($, nav.source === 'saved' ? 'saved' : 'live', nav as NavStep)
    }
    if (asked === 'off') {
      await set(false)
      return { text: 'Pictures are off: they show as their caption and ↗ link, and nothing goes to the proxy.', isTextDisplayOnly: true as const }
    }
    if (asked !== 'on' && asked !== '') return { text: 'Use /sourcecheck-images on or /sourcecheck-images off.', isTextDisplayOnly: true as const }
    if (live.imagesOn && asked === '') {
      return { text: `Pictures are on, through ${PROXY_NAME}. /sourcecheck-images off turns them off.`, isTextDisplayOnly: true as const }
    }
    let answer: string
    try {
      answer = await $.ui.ask(PROXY_NOTICE, { header: 'Pictures', options: [`Yes, show pictures through ${PROXY_NAME}`, 'No, keep them off'] })
    } catch {
      return { text: 'Pictures stay off.', isTextDisplayOnly: true as const }
    }
    if (!answer.startsWith('Yes')) return { text: 'Pictures stay off.', isTextDisplayOnly: true as const }
    await set(true)
    return { text: `Pictures are on: they come through ${PROXY_NAME}. /sourcecheck-images off turns them off.`, isTextDisplayOnly: true as const }
  }).catch(() => ({ text: 'Sourcecheck: the command failed.', isTextDisplayOnly: true as const }))

  on('command.run', { command: 'sourcecheck-clear' }, async $ => {
    const trace = await read($, traceAtom)
    if (trace.items.length === 0) return { text: 'The live trail is already empty.', isTextDisplayOnly: true }
    let answer: string
    try {
      answer = await $.ui.ask(`Reset this session's live trail (${plural(trace.items.length, 'row')})?`, {
        header: 'Reset trail',
        options: ['Yes, reset', 'Cancel'],
      })
    } catch {
      return { text: 'Cancelled.', isTextDisplayOnly: true }
    }
    if (answer !== 'Yes, reset') return { text: 'Cancelled; the trail is unchanged.', isTextDisplayOnly: true }
    await persist($) // the old trace stays in history
    const fresh = await freshTrace($)
    await update($, traceAtom, () => fresh)
    await update($, navAtom, () => ({ screen: 'list', source: 'live' }))
    await update($, readerAtom, () => null)
    await update($, liveAtom, l => ({ ...l, hasAutoOpened: false }))
    $.ui.status(undefined)
    return { text: 'Live trail reset (the previous one is kept in history).', isTextDisplayOnly: true }
  }).catch(() => ({ text: 'Sourcecheck: the command failed.', isTextDisplayOnly: true as const }))

  // ---- drawing
  // The person's wheel and scroll keys move the content, never the engine's window (the chrome stays put).
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    try {
      if (e.origin.kind === 'person' && e.by !== 0) {
        const now = await read($, scrollAtom)
        // Home / End arrive as the whole tree; a wheel tick moves three rows; arrows one; pages a window.
        const isEdge = !e.pointer && Math.abs(e.by) >= e.contentRows - 1 && Math.abs(e.by) > e.bodyRows
        const by = isEdge ? Math.sign(e.by) * 1e9 : e.pointer ? e.by * 3 : Math.abs(e.by) >= e.bodyRows ? Math.sign(e.by) * (layout.view - 2) : e.by
        await setScroll($, now + by)
      }
    } catch {
      // a scroll lost is no harm
    }
    return next({ ...e, offset: SCROLL_PIN })
  }).catch(($, e, next) => next({ ...e, offset: SCROLL_PIN }))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const cols = Math.max(20, e.props.bodyColumns)
    const bodyRows = e.props.scroll.bodyRows
    if (e.props.scroll.offset !== SCROLL_PIN) pinWindow($)
    const scroll = await read($, scrollAtom)
    const nav = await read($, navAtom)
    const live = await read($, liveAtom)
    const liveTrace = await read($, traceAtom)
    const viewed = nav.source === 'saved' ? await read($, viewedAtom) : null
    const trace = nav.source === 'saved' && viewed ? viewed : liveTrace
    const isSaved = nav.source === 'saved' && viewed !== null
    // The elapsed clock redraws the tree alone: a page being read is not drawn again every second.
    const tick = nav.screen === 'list' ? await read($, tickAtom) : 0
    const now = Math.max(tick, ...trace.items.map(i => i.endedAt ?? i.startedAt), trace.startedAt)

    const toList = (source: 'live' | 'saved') => () => setNav($, { screen: 'list', source })
    const source: 'live' | 'saved' = isSaved ? 'saved' : 'live'
    const openItem = async (itemId: string) => {
      await navigate($, { screen: 'detail', source, itemId }, nav.screen !== 'list')
      const item = trace.items.find(i => i.id === itemId)
      if (item?.kind === 'fetch') openPage($, source, itemId)
    }
    const openUrl = async (page: NavPage) => {
      await navigate($, { screen: 'page', source, page }, true)
      openUrlPage($, source, page)
    }
    const openHit = (searchId: string, index: number) => {
      const hit = trace.items.find(i => i.id === searchId)?.results?.[index]
      if (hit) void openUrl({ url: hit.url, title: hit.title, searchId })
    }
    const back = () => goBack($)
    const toggleFollow = async () => {
      const next = await update($, liveAtom, l => ({ ...l, isFollowing: !l.isFollowing }))
      $.ui.toast(next.isFollowing ? 'Live follow on: the pane will show the page Claude is reading.' : 'Live follow stopped.')
    }

    // ---- the browser chrome: tabs, then ‹ › ⟳ and the address
    const shownItem = nav.screen === 'detail' ? trace.items.find(i => i.id === nav.itemId) : undefined
    const tabOf = (step: NavStep): Pick<Tab, 'icon' | 'label'> => {
      if (step.screen === 'detail') {
        const it = trace.items.find(i => i.id === step.itemId)
        if (!it) return { icon: '·', label: `#${step.itemId ?? '?'}` }
        return it.kind === 'search' ? { icon: '🔍', label: it.query ?? '' } : { icon: '📄', label: titleFor(trace, it) }
      }
      if (step.screen === 'page') return { icon: '🌐', label: step.page?.title || shortUrl(step.page?.url ?? '') }
      return { icon: '🌳', label: isSaved ? 'Saved trail' : 'Trail' }
    }
    const openStep = async (step: NavStep) => {
      await navigate($, { ...step, source }, true)
      loadStep($, source, step)
    }
    const here = activeKeyOf(nav)
    const urlOf = (step: NavStep): string | undefined =>
      step.screen === 'page' ? step.page?.url : step.screen === 'detail' ? trace.items.find(i => i.id === step.itemId && i.kind === 'fetch')?.url : undefined
    const tabs: Tab[] = [{ screen: 'list' } as NavStep, ...(nav.tabs ?? [])].map(step => {
      const url = urlOf(step)
      const base = tabOf(step)
      return {
        key: `tab:${stepKey(step)}`,
        ...base,
        // No site icon is fetched: a page's tab shows 🌐.
        icon: url ? '🌐' : base.icon,
        isActive: stepKey(step) === here,
        onPress: () => void openStep(step),
        onClose: step.screen === 'list' ? undefined : () => void closeTabs($, 'one', stepKey(step)),
      }
    })
    const address: Address =
      nav.screen === 'page' && nav.page
        ? addressOf(nav.page.url)
        : shownItem?.kind === 'fetch' && shownItem.url
          ? addressOf(shownItem.url)
          : shownItem?.kind === 'search'
            ? { icon: '🔍', host: shownItem.query ?? '', rest: '  · search' }
            : { icon: '🌳', host: isSaved ? 'saved trail' : 'research trail', rest: trace.title ? `  · ${trace.title}` : '' }
    const isPage = nav.screen === 'page' || shownItem?.kind === 'fetch'
    const shownStart = stripWindow(tabs, live.tabStart ?? 0, cols, live.tabScrolledAt !== here).first
    /** The view under the fixed chrome, scrolled by `scroll` (clamped to what it measures). */
    /**
     * The view under the fixed chrome. Built and measured only when what it
     * shows changed (`sig`): a scroll tick reuses both. Handed to the surface
     * cut to the window (a screen above, two below), the rest kept as spacers.
     */
    const frame = (build: () => unknown, sig?: string) => {
      const fullSig = sig === undefined ? undefined : `${sig}|${cols}|${e.surface}|${menuOf(live).isOpen}`
      let built = fullSig !== undefined && viewMemo?.sig === fullSig ? viewMemo : undefined
      if (!built) {
        const view = build()
        built = { sig: fullSig ?? '', view, measured: measure(view, cols) }
        viewMemo = fullSig !== undefined ? built : undefined
      }
      const view = viewRows(menuOf(live), bodyRows)
      layout = { rows: built.measured.rows + 2, view, keys: built.measured.keys }
      const top = Math.min(scroll, Math.max(0, layout.rows - layout.view))
      const visible = cutToWindow(built.view, built.measured, top - view, top + 2 * view)
      // At most 2 MiB of Image bytes per drawing: pictures on screen first, the margins' after.
      const onScreen = new Set(imagesIn(cutToWindow(built.view, built.measured, top, top + view)).map(i => String(i.key ?? i.props?.key ?? '')))
      return withFixedChrome(els, chrome, top, bodyRows, fitImageBudget(visible, onScreen))
    }
    const chrome: ChromeProps = {
      els,
      cols,
      tabs,
      address,
      canBack: (nav.back?.length ?? 0) > 0 || nav.screen !== 'list' || isSaved,
      canForward: (nav.forward?.length ?? 0) > 0,
      onBack: back,
      onForward: () => goForward($),
      // The address goes to the clipboard; the pane opens nothing in the browser.
      onCopyAddress: url =>
        void (async () => {
          const copied = await $.ui.copy({ text: url, surface: e.surface })
          $.ui.toast(copied.isCopied ? 'Address copied.' : 'Could not copy the address.')
        })().catch(() => undefined),
      onRefresh: isPage
        ? () => void reload($)
        : () => {
            void (async () => {
              const index = await loadIndex($)
              await update($, historyAtom, () => index)
              $.ui.toast('Yenilendi.')
            })().catch(() => undefined)
          },
      tabStart: live.tabStart ?? 0,
      followActive: live.tabScrolledAt !== here,
      // The strip scrolls from where it is drawn now (which may have followed the active tab).
      onTabScroll: by =>
        void update($, liveAtom, l => ({ ...l, tabStart: Math.max(0, Math.min((nav.tabs ?? []).length - 1, shownStart + by)), tabScrolledAt: here })),
      menu: {
        isOpen: live.isTabMenuOpen === true,
        onToggle: () => void update($, liveAtom, l => ({ ...l, isTabMenuOpen: !l.isTabMenuOpen })),
        onCloseOthers: () => void closeTabs($, 'others'),
        onCloseRight: () => void closeTabs($, 'right'),
        onCloseLeft: () => void closeTabs($, 'left'),
        onCloseAll: () => void closeTabs($, 'all'),
      },
      surface: e.surface,
      isFollowing: isSaved ? undefined : live.isFollowing,
      onToggleFollow: isSaved ? undefined : toggleFollow,
    }

    if (nav.screen === 'history') {
      const entries = await read($, historyAtom)
      return HistoryView({
        els,
        entries,
        cols,
        currentId: liveTrace.id,
        onBack: toList('live'),
        onPick: entry => {
          void (async () => {
            const loaded = entry.id === liveTrace.id ? null : await loadTrace($, entry)
            if (entry.id === liveTrace.id) {
              await setNav($, { screen: 'list', source: 'live' })
              return
            }
            if (!loaded) {
              $.ui.toast('This trail file was not found (it may have been deleted or overwritten).')
              return
            }
            const now = await $.clock.now()
            await update($, viewedAtom, () => settlePending(loaded.trace, now, 'saved before it finished'))
            for (const [rowId, saw] of Object.entries(loaded.modelSaw)) await setSaw($, loaded.trace.id, rowId, saw)
            await update($, navAtom, () => ({ screen: 'list', source: 'saved' }))
          })().catch(() => undefined)
        },
      })
    }

    if (nav.screen === 'page' && nav.page) {
      const page = nav.page
      const reader = await read($, readerAtom)
      const images = live.imagesOn ? withPixels(await read($, imagesAtom)) : null
      const hit = page.searchId ? trace.items.find(i => i.id === page.searchId)?.results?.find(r => r.url === page.url) : undefined
      // What the search that listed this page handed Claude: shown when that is all Claude saw of it.
      const searchSaw = page.searchId ? await getSaw($, trace.id, page.searchId) : null
      return frame(() => PageView({
        els,
        chrome,
        trace,
        page,
        reader,
        images,
        imagesOn: live.imagesOn === true,
        imageMode: e.surface === 'terminal' ? (live.imageMode ?? 'blocks') : 'blocks',
        modelSaw: searchSaw ?? undefined,
        surface: e.surface,
        cols,
        isFollowing: live.isFollowing,
        isSaved,
        onToggleFollow: toggleFollow,
        onBack: back,
        onOpen: openItem,
        onOpenHit: openHit,
        onOpenUrl: (url, title) => void openUrl({ url, title }),
        onNextHit: () => nextHit($),
        onRetry: () => openUrlPage($, source, page, true),
      }), `page|${source}|${page.url}|${page.searchId}|${hit?.snippet?.length}|${searchSaw?.length}|${imagesStamp(images)}|${live.imagesOn}|${live.imageMode}|${readerStamp(reader)}|${live.isFollowing}|${isSaved}|${fetchRefFor(trace, page.url, '0')}`)
    }

    if (nav.screen === 'detail' && nav.itemId !== undefined) {
      const item = trace.items.find(i => i.id === nav.itemId)
      if (item) {
        const reader = item.kind === 'fetch' ? await read($, readerAtom) : null
        const images = item.kind === 'fetch' && live.imagesOn ? withPixels(await read($, imagesAtom)) : null
        const saw = await getSaw($, trace.id, item.id)
        const textKey = `${source}:${item.id}`
        return frame(() => DetailView({
          els,
          chrome,
          trace,
          item,
          modelSaw: saw ?? undefined,
          isTextExpanded: live.expandedText === textKey,
          onToggleText: () => void update($, liveAtom, l => ({ ...l, expandedText: l.expandedText === textKey ? undefined : textKey })),
          reader,
          images,
          imagesOn: live.imagesOn === true,
          imageMode: e.surface === 'terminal' ? (live.imageMode ?? 'blocks') : 'blocks',
          surface: e.surface,
          cols,
          isFollowing: live.isFollowing,
          isSaved,
          onToggleFollow: toggleFollow,
          onBack: back,
          onOpen: openItem,
          onOpenHit: openHit,
          onOpenUrl: (url, title) => void openUrl({ url, title }),
          onNextHit: () => nextHit($),
          onRetry: () => {
            $.clock.after(0, () => void loadReader($, source, item.id, true).catch(() => undefined))
          },
        }), [
          'detail', source, trace.id, item.id, item.status, item.endedAt, item.pageTitle, item.summary?.length, item.modelChars,
          item.kind === 'search' ? `${item.results?.length}|${trace.items.length}|${trace.items.filter(i => i.kind === 'fetch').map(i => i.status[0]).join('')}` : '',
          saw?.length, saw?.kind, live.expandedText === textKey, readerStamp(reader), imagesStamp(images), live.imagesOn, live.imageMode, live.isFollowing, isSaved,
        ].join('|'))
      }
    }

    return frame(() => ListView({
      els,
      chrome,
      trace,
      cols,
      now,
      isRunning: live.isRunning,
      isSaved,
      isFollowing: live.isFollowing,
      onToggleFollow: toggleFollow,
      onOpen: openItem,
      onOpenHit: openHit,
      onHistory: () => {
        void (async () => {
          const index = await loadIndex($)
          await update($, historyAtom, () => index)
          await setNav($, { screen: 'history', source: 'live' })
        })().catch(() => undefined)
      },
      onBack: () => setNav($, { screen: 'history', source: 'live' }),
      sourceCount: sourcesOf(trace).length,
      onBibliography: () => {
        void (async () => {
          const text = bibliography(trace, 'md', await $.clock.now())
          const copied = await $.ui.copy({ text, surface: e.surface })
          $.ui.toast(
            copied.isCopied
              ? `Bibliography copied to the clipboard (${plural(sourcesOf(trace).length, 'source')}). For a file: /sourcecheck-bib [md|bib|txt]`
              : 'Could not copy to the clipboard. To write a file: /sourcecheck-bib [md|bib|txt]',
          )
        })().catch(() => undefined)
      },
    }))
  })
}
