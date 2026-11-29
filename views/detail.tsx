// The detail of one row: a search's hits, or a fetch's question, what was
// learned, and the page in reader mode: the text WebFetch handed Claude.
// Views are plain functions, called directly (not JSX components).

import type { ModelSaw, NavPage, PageImages, ReaderDoc, ReaderParagraph } from '../types'
import { drawPicture } from './picture'
import { blocksToMarkdown, type Block } from '../lib/readable'
import { fetchRefFor, type Trace, type TraceItem } from '../lib/trace'
import { searchSummary } from '../lib/parse-search'
import { firstLine, shortUrl, sourceQueryOf, titleFor } from '../lib/tree'
import { domainOf } from '../lib/urls'
import { C, type Els } from './list'
import type { ChromeProps } from './chrome'
import { plural } from '../lib/text'

export type DetailProps = {
  els: Els
  chrome: ChromeProps
  trace: Trace
  item: TraceItem
  reader: ReaderDoc | null
  /** The page's pictures, loaded through the proxy while pictures are on. */
  images?: PageImages | null
  /** The person turned pictures on (/sourcecheck-images). */
  imagesOn?: boolean
  /** Real pixels, or cells. */
  imageMode?: 'blocks' | 'pixels'
  surface?: string
  cols: number
  isFollowing: boolean
  isSaved: boolean
  onBack: () => void
  onOpen: (id: string) => void
  onRetry: () => void
  onToggleFollow: () => void
  /** Opens a search hit in the pane. */
  onOpenHit: (searchId: string, index: number) => void
  /** Opens any URL in the pane (a link in a page). */
  onOpenUrl: (url: string, title?: string) => void
  /** Scrolls to the next marked sentence. */
  onNextHit?: () => void
  /** What the model read from this call, word for word (Claude Code's record). */
  modelSaw?: ModelSaw
  isTextExpanded?: boolean
  onToggleText?: () => void
}

/** A page the person opened in the pane: a search hit or a link, not a Claude WebFetch. */
export type PageProps = Omit<DetailProps, 'item'> & { page: NavPage }



// One Text string child holds at most 10,000 characters.
const MAX_CHILD = 9_000
const chunks = (text: string): string[] => {
  const out: string[] = []
  for (let i = 0; i < text.length; i += MAX_CHILD) out.push(text.slice(i, i + MAX_CHILD))
  return out.length ? out : ['']
}

/** A framed box with a colored title line. */
function card(els: Els, color: string, title: string, body: unknown) {
  const { Box, Text } = els
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} marginTop={1}>
      <Text color={color} weight="bold">
        {title}
      </Text>
      {body as never}
    </Box>
  )
}


function statusLine(p: DetailProps) {
  const { Text } = p.els
  const { item } = p
  const time = item.endedAt !== undefined ? ` ${((item.endedAt - item.startedAt) / 1000).toFixed(1)}s` : ''
  const from = item.kind === 'fetch' ? sourceQueryOf(p.trace, item.id) : undefined
  return (
    <Text wrap="truncate-end">
      {item.status === 'pending' ? (
        <Text color={C.pending}>{item.kind === 'fetch' ? '⏳ Claude is reading…' : '⏳ searching…'}</Text>
      ) : item.status === 'ok' ? (
        <Text color={C.ok}>{`✓ ${item.kind === 'fetch' ? 'read' : 'done'}${time}`}</Text>
      ) : (
        <Text color={C.error}>{item.status === 'denied' ? '✗ denied' : '✗ error'}</Text>
      )}
      {from ? <Text dimColor>{`  ↳ from the search 🔍 "${from}"`}</Text> : ''}
      {item.agentLabel ? <Text color={C.agent}>{`  🤖 subagent ${item.agentLabel}`}</Text> : ''}
    </Text>
  )
}

function searchDetail(p: DetailProps) {
  const { Box, Text, Button, Link } = p.els
  const { item, trace } = p
  const results = item.results ?? []
  return (
    <Box flexDirection="column" width={p.cols}>
      <Box marginTop={1}>
        <Text color={C.search} weight="bold" wrap="wrap">
          {`🔍 ${item.query ?? ''}`}
        </Text>
      </Box>
      {statusLine(p)}
      {item.error ? <Text color={C.error} wrap="wrap">{item.error}</Text> : null}
      {card(
        p.els,
        C.search,
        item.results ? `Results · ${results.length}` : 'Results',
        <Box flexDirection="column">
          {item.status === 'pending' ? <Text dimColor>Waiting…</Text> : null}
          {item.results && results.length === 0 ? <Text dimColor>No results came back.</Text> : null}
          {!item.results && item.rawResult ? (
            <Box flexDirection="column">
              <Text dimColor>Could not parse the results; raw text:</Text>
              {chunks(item.rawResult).map(part => (
                <Text wrap="wrap">{part}</Text>
              ))}
            </Box>
          ) : null}
          {results.map((hit, index) => {
            const ref = fetchRefFor(trace, hit.url, item.id)
            const gist = firstLine(hit.snippet, 160)
            return (
              <Box flexDirection="column" marginTop={index === 0 ? 0 : 1}>
                <Button key={`hit:${item.id}:${index}`} plain onPress={() => p.onOpenHit(item.id, index)}>
                  <Text wrap="truncate-end">
                    {ref ? <Text color={C.ok}>{'📄 '}</Text> : <Text color={C.search}>{'🌐 '}</Text>}
                    <Text weight="bold">{hit.title}</Text>
                  </Text>
                </Button>
                {gist ? (
                  <Box paddingLeft={3}>
                    <Text dimColor wrap="truncate-end">
                      {gist}
                    </Text>
                  </Box>
                ) : null}
                <Box flexDirection="row" gap={2} paddingLeft={3}>
                  {/* The site's name only: the hit opens in the pane, and its address is copied from there. */}
                  <Text dimColor>{domainOf(hit.url)}</Text>
                  {ref ? (
                    <Button key={`ref:${item.id}:${index}`} plain onPress={() => p.onOpen(ref)}>
                      <Text color={C.ok}>{`→ #${ref} opened`}</Text>
                    </Button>
                  ) : null}
                </Box>
              </Box>
            )
          })}

        </Box>,
      )}
      {modelText(p, '✎ What the search returned', C.search)}
    </Box>
  )
}

/**
 * One picture of the page. Pictures off (the default): its caption and ↗
 * where it is; nothing is downloaded. On: drawn from the PNG the proxy sent
 * (real pixels, or cells), its caption under it.
 */
function picture(p: Pick<DetailProps, 'els' | 'images' | 'imagesOn' | 'imageMode' | 'surface'>, key: string, para: ReaderParagraph, index: number, measure: number, isFirst: boolean) {
  const { Box, Text, Link } = p.els
  const alt = para.sentences[0]?.text ?? ''
  const src = para.src ?? ''
  const doc = p.imagesOn && p.images?.key === key ? p.images.items[src] : undefined
  const caption = (note?: string) => (
    <Box flexDirection="row" gap={2} width={measure}>
      <Box flexShrink={1}>
        <Text color={C.tree} wrap="wrap">
          {`▣ ${alt || 'image'}${note ? ` ${note}` : ''}`}
        </Text>
      </Box>
      {/^https?:\/\//i.test(src) ? <Link href={src} label="↗ open" /> : null}
    </Box>
  )
  if (doc?.status === 'ok' && doc.rgb && doc.width && doc.height) {
    return (
      <Box flexDirection="column" marginTop={isFirst ? 0 : 1} alignItems="flex-start" width={measure}>
        {drawPicture({
          els: p.els,
          surface: p.surface,
          mode: p.imageMode ?? 'blocks',
          thumb: { width: doc.width, height: doc.height, rgb: doc.rgb },
          pixels: doc.pixels,
          // Cells: two pixels across each; real pixels: about eight a cell. Never wider than the column.
          columns: Math.max(8, Math.min(measure, doc.pixels?.base64 ? Math.ceil(doc.pixels.width / 8) : Math.ceil(doc.width / 2))),
          maxRows: 24,
          key: `img:${index}`,
          alt,
          cacheKey: src,
        }) as never}
        {caption()}
      </Box>
    )
  }
  const note =
    doc?.status === 'loading' ? '· loading through wsrv.nl…' : doc?.status === 'error' ? `· not shown (${doc.error ?? 'error'})` : undefined
  return (
    <Box marginTop={isFirst ? 0 : 1} width={measure}>
      {caption(note)}
    </Box>
  )
}

const MAX_MARKDOWN = 90_000

const toBlock = (para: ReaderParagraph): Block => ({
  kind: para.kind,
  text: para.sentences.map(s => s.text).join(para.kind === 'pre' ? '\n' : ' '),
  md: para.md,
  isRow: para.isRow,
  isHeaderRow: para.isHeaderRow,
  lang: para.lang,
  depth: para.depth,
  isQuote: para.isQuote,
})

type ReaderArgs = {
  /** The reader doc's key: a row id, or `url:<url>` for a page opened in the pane. */
  key: string
  url: string
}

/** The reading column: the pane's width, less its side padding. */
const READ_PAD = 2
/** The highlighter: a soft, theme-aware background behind the matching sentences. */
const MARKER_BG = 'diffAddedDimmed'
const MARKER_BAR = 'diffAdded'

const wordsIn = (paragraphs: readonly ReaderParagraph[]): number =>
  paragraphs.reduce((n, para) => n + para.sentences.reduce((m, s) => m + (s.text.match(/\S+/g)?.length ?? 0), 0), 0)

/** The page in reader mode, laid out as an article: a header, a padded column, marked sentences. */
function readerBody(
  p: Pick<DetailProps, 'els' | 'reader' | 'onOpenUrl' | 'onRetry' | 'cols' | 'images' | 'imagesOn' | 'imageMode' | 'surface'> & { onNextHit?: () => void },
  a: ReaderArgs,
) {
  const { Box, Text, Button, Link, Markdown } = p.els as typeof p.els & { Markdown: (props: never) => unknown }
  const Md = Markdown as never as (props: {
    key?: string
    text: string
    onLinkPress?: (link: { href: string }) => void
  }) => never
  const doc = p.reader
  const url = a.url
  const measure = Math.max(20, p.cols - READ_PAD * 2)
  const header = (meta: unknown) => (
    <Box flexDirection="column" marginTop={1}>
      <Text wrap="truncate-end">
        <Text color="claude" weight="bold">
          {'📖 Reader mode'}
        </Text>
        {meta as never}
      </Text>
      <Text color="subtle">{'─'.repeat(Math.max(1, Math.min(p.cols, measure + READ_PAD * 2)))}</Text>
    </Box>
  )

  if (!doc || doc.itemId !== a.key || doc.status === 'loading') {
    return (
      <Box flexDirection="column">
        {header(null)}
        <Box paddingX={READ_PAD} marginTop={1}>
          <Text color={C.pending}>{doc?.origin === 'pane' ? '⏳ Fetching the page…' : '⏳ Reading the record…'}</Text>
        </Box>
      </Box>
    )
  }
  if (doc.status === 'held') {
    return (
      <Box flexDirection="column">
        {header(null)}
        <Box flexDirection="column" paddingX={READ_PAD} marginTop={1} gap={1}>
          <Text color={C.pending} wrap="wrap">
            {doc.error ?? 'The pane does not open this page.'}
          </Text>
          <Text color="subtle" wrap="truncate-end">
            {url}
          </Text>
        </Box>
      </Box>
    )
  }
  if (doc.status === 'error' || doc.status === 'empty') {
    return (
      <Box flexDirection="column">
        {header(null)}
        <Box flexDirection="column" paddingX={READ_PAD} marginTop={1} gap={1}>
          <Text color={C.pending} wrap="wrap">
            {doc.status === 'empty'
              ? doc.origin === 'pane'
                ? 'This page has almost no text without JavaScript or a sign-in.'
                : 'WebFetch got almost no text from this page (it may need JavaScript or a sign-in); what Claude read is under ✎ above.'
              : `The page could not be fetched: ${doc.error ?? 'unknown error'}`}
          </Text>
          <Text color="subtle" wrap="truncate-end">
            {url}
          </Text>
          {doc.origin === 'pane' ? (
            <Button key="retry" plain dimColor onPress={p.onRetry}>
              Try again
            </Button>
          ) : null}
        </Box>
      </Box>
    )
  }

  const words = wordsIn(doc.paragraphs)
  const minutes = Math.max(1, Math.round(words / 200))
  const hasPictures = doc.paragraphs.some(para => para.kind === 'img')
  const pictureNote = !hasPictures
    ? ''
    : p.imagesOn
      ? ' Pictures come through wsrv.nl, a third-party proxy: it sees your IP address and each picture\'s address.'
      : ' Pictures are off: /sourcecheck-images can show them through wsrv.nl, a third-party proxy (you are asked first).'
  const note =
    doc.origin === 'pane'
      ? `Not what Claude read: Claude did not open this page, so the pane fetched its HTML just now (one request; no scripts or cookies). It may differ from what Claude would see. Links are removed.${pictureNote}`
      : `The page as Claude read it: the text WebFetch handed the model, from Claude Code's record. Nothing was fetched; links are removed.${pictureNote}`

  // Runs of plain paragraphs draw as one Markdown (headings, links, code,
  // tables as Claude's replies draw them); a paragraph with a match draws on
  // its own: a thin bar at its left, the matching sentences on a marker.
  const parts: unknown[] = []
  let run: Block[] = []
  let used = 0
  let isCut = doc.isCut
  let hitIndex = 0
  const flushRun = () => {
    if (run.length === 0) return
    let md = blocksToMarkdown(run, measure)
    if (used + md.length > MAX_MARKDOWN) {
      md = md.slice(0, Math.max(0, MAX_MARKDOWN - used))
      isCut = true
    }
    used += md.length
    // A link pressed in the page opens in the pane too (where the surface reports clicks).
    if (md.trim()) {
      parts.push(
        <Box marginTop={parts.length ? 1 : 0} width={measure}>
          <Md key={`md:${parts.length}`} text={md} onLinkPress={link => p.onOpenUrl(link.href)} />
        </Box>,
      )
    }
    run = []
  }
  let imageIndex = 0
  for (const para of doc.paragraphs) {
    if (used >= MAX_MARKDOWN) {
      isCut = true
      break
    }
    if (para.kind === 'img') {
      flushRun()
      parts.push(picture(p, a.key, para, imageIndex++, measure, parts.length === 0))
      continue
    }
    // A table row stays in its table, marks or not: drawn apart, it would split the table.
    if (para.isRow || !para.sentences.some(s => s.isHit)) {
      run.push(toBlock(para))
      continue
    }
    flushRun()
    const isHeading = para.kind === 'h1' || para.kind === 'h2' || para.kind === 'h3'
    parts.push(
      <Box key={`hit-${hitIndex++}`} flexDirection="row" marginTop={parts.length ? 1 : 0} width={measure}>
        <Box width={1} backgroundColor={MARKER_BAR} />
        <Box paddingLeft={1} flexGrow={1}>
          <Text wrap="wrap" weight={isHeading ? 'bold' : undefined}>
            {para.kind === 'li' ? '• ' : ''}
            {para.sentences.map((s, i) => {
              const gap = i > 0 ? ' ' : ''
              const text = s.text.slice(0, MAX_CHILD)
              return s.isHit ? (
                <Text>
                  {gap}
                  <Text backgroundColor={MARKER_BG} color="text">
                    {text}
                  </Text>
                </Text>
              ) : (
                `${gap}${text}`
              )
            })}
          </Text>
        </Box>
      </Box>,
    )
  }
  flushRun()

  return (
    <Box flexDirection="column">
      {header(<Text dimColor>{`   ${domainOf(url)} · ~${minutes} min read · ${plural(words, 'word')}`}</Text>)}
      <Box flexDirection="row" paddingX={READ_PAD} gap={2}>
        <Text dimColor italic wrap="wrap">
          {note}
        </Text>
        {doc.hits > 1 && p.onNextHit ? (
          <Button key="next-hit" plain dimColor onPress={p.onNextHit}>
            Next mark
          </Button>
        ) : null}
      </Box>
      <Box flexDirection="column" paddingX={READ_PAD} marginTop={1}>
        {parts as never}
        {isCut ? (
          <Box marginTop={1}>
            <Text dimColor italic>
              … the rest of the page is not shown in the pane.
            </Text>
          </Box>
        ) : (
          <Box marginTop={1}>
            <Text color="subtle">{'· · ·'}</Text>
          </Box>
        )}
      </Box>
    </Box>
  )
}

const kb = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** What the model read, as Claude Code handed it over: a word-for-word record, not an estimate. */
const KIND_LABEL: Record<ModelSaw['kind'], string> = {
  page: "the page's own text (for a long page, its start, then a summary of the rest)",
  extract: "a model's summary of the page (WebFetch handed over no page text)",
  search: "the search's result",
  error: 'an error or denial message',
}

/** The start shown before "show all". */
const TEXT_PREVIEW = 1_500

/** The model's text, word for word: its start, or all of it on request. */
function modelText(p: DetailProps, title: string, color: string) {
  const { Box, Text, Button } = p.els
  const saw = p.modelSaw
  if (!saw) {
    return card(
      p.els,
      color,
      title,
      <Text color={C.pending}>{p.item.status === 'pending' ? '⏳ The tool is still running: the model has read nothing yet.' : 'What the model read was not recorded for this row (an older trail).'}</Text>,
    )
  }
  const isCut = saw.text.length < saw.length
  // A search's text, less its link list (the links are listed above): the summary it wrote.
  const body = saw.kind === 'search' ? searchSummary(saw.text) : saw.text
  const shown = p.isTextExpanded ? body : body.slice(0, TEXT_PREVIEW)
  const hasMore = !p.isTextExpanded && body.length > TEXT_PREVIEW
  return card(
    p.els,
    color,
    title,
    <Box flexDirection="column">
      <Text dimColor wrap="wrap">
        {saw.kind === 'search'
          ? `The text the search gave the model, link list removed · Claude Code's record, verbatim`
          : `${KIND_LABEL[saw.kind]} · ${plural(saw.length, 'character')} · Claude Code's record, verbatim`}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {body
          ? chunks(shown).map(part => <Text wrap="wrap">{part}</Text>)
          : <Text dimColor>{saw.kind === 'search' ? 'The search returned no text besides its link list.' : '(empty)'}</Text>}
      </Box>
      {hasMore || p.isTextExpanded ? (
        <Box marginTop={1}>
          <Button key="model-text-toggle" plain dimColor onPress={() => p.onToggleText?.()}>
            {p.isTextExpanded ? '▴ show less' : `▾ show all (${plural(body.length, 'character')})`}
          </Button>
        </Box>
      ) : null}
      {isCut ? <Text dimColor>{`… the record keeps the first ${plural(saw.text.length, 'character')}.`}</Text> : null}
    </Box>,
  )
}

/**
 * Did Claude really read this page? Only what Claude Code itself recorded:
 * WebFetch's record of the download, and the text the model was handed
 * (shown below, word for word); whether the answer names the page, by its
 * exact URL. No estimate, nothing that depends on the page's language.
 */
function verification(p: DetailProps) {
  const { Box, Text } = p.els
  const { item } = p
  const lines: unknown[] = []
  if (item.status === 'pending') {
    lines.push(<Text color={C.pending}>⏳ WebFetch is running…</Text>)
  } else if (item.status === 'denied') {
    lines.push(<Text color={C.error} wrap="wrap">✗ The call was denied: the model read the denial message, not the page.</Text>)
  } else if (item.status === 'error' || (item.httpCode !== undefined && item.httpCode >= 400)) {
    lines.push(
      <Text color={C.error} wrap="wrap">
        {`✗ WebFetch could not get the page${item.httpCode ? ` (HTTP ${item.httpCode})` : ''}: the model read the error message, not the page.`}
      </Text>,
    )
  } else {
    const facts = [
      item.httpCode ? `HTTP ${item.httpCode}${item.codeText ? ` ${item.codeText}` : ''}` : undefined,
      item.bytes !== undefined ? `${kb(item.bytes)} downloaded` : undefined,
      item.fetchMs !== undefined ? `${(item.fetchMs / 1000).toFixed(1)} s` : undefined,
    ].filter(Boolean)
    lines.push(
      <Text wrap="wrap">
        <Text color={C.ok}>{'✓ '}</Text>
        {`WebFetch downloaded the page${facts.length ? `: ${facts.join(' · ')}` : ''}`}
      </Text>,
    )
    if (item.finalUrl && item.url && item.finalUrl.replace(/\/$/, '') !== item.url.replace(/\/$/, '')) {
      lines.push(<Text dimColor wrap="wrap">{`↪ redirected: ${item.finalUrl}`}</Text>)
    }
    if (p.modelSaw) {
      lines.push(
        <Text wrap="wrap">
          <Text color={C.ok}>{'✓ '}</Text>
          {`The model read ${plural(p.modelSaw.length, 'character')}: ${KIND_LABEL[p.modelSaw.kind]} (below, verbatim).`}
        </Text>,
      )
    }
  }
  lines.push(<Text dimColor italic wrap="wrap">Source: Claude Code's tool record. No guessing, no text comparison.</Text>)
  return card(p.els, 'permission', '🔎 Did Claude really read this page?', <Box flexDirection="column">{lines as never}</Box>)
}

function fetchDetail(p: DetailProps) {
  const { Box, Text, Link } = p.els
  const { item } = p
  const title = (p.reader?.itemId === item.id && p.reader.title) || titleFor(p.trace, item)
  return (
    <Box flexDirection="column" width={p.cols}>
      <Box marginTop={1}>
        <Text weight="bold" color="claude" wrap="wrap">
          {`📄 ${title}`}
        </Text>
      </Box>
      {statusLine(p)}
      {verification(p)}
      {card(
        p.els,
        C.search,
        "? Claude's question",
        <Box flexDirection="column">
          {chunks(item.prompt ?? '—').map(part => (
            <Text wrap="wrap" italic>
              {part}
            </Text>
          ))}
        </Box>,
      )}
      {modelText(p, '✎ What the model read', C.ok)}
      {readerBody(p, { key: item.id, url: item.url ?? '' })}
    </Box>
  )
}

/** A page the person opened from a search hit or a link: what Claude saw of it, and the page itself. */
export function PageView(p: PageProps) {
  const { Box, Text, Button, Link } = p.els
  const { page, trace } = p
  const key = `url:${page.url}`
  const search = page.searchId ? trace.items.find(i => i.id === page.searchId) : undefined
  const hit = search?.results?.find(r => r.url === page.url)
  const fetchedBy = fetchRefFor(trace, page.url, '0')
  const title = (p.reader?.itemId === key && p.reader.title) || page.title || hit?.title || shortUrl(page.url)
  return (
    <Box flexDirection="column" width={p.cols}>
      <Box marginTop={1}>
        <Text weight="bold" color={C.search} wrap="wrap">
          {`🌐 ${title}`}
        </Text>
      </Box>
      <Text wrap="truncate-end">
        {search ? <Text dimColor>{`in the results of the search 🔍 "${search.query ?? ''}"`}</Text> : <Text dimColor>opened from the pane</Text>}
        {fetchedBy ? '' : <Text dimColor>{' · not opened by WebFetch'}</Text>}
      </Text>
      {fetchedBy ? (
        <Button key={`fetched:${fetchedBy}`} plain onPress={() => p.onOpen(fetchedBy)}>
          <Text color={C.ok}>{`→ #${fetchedBy} WebFetch opened this page`}</Text>
        </Button>
      ) : null}
      {search && hit?.snippet
        ? card(
            p.els,
            C.search,
            '👁 Text in the search result',
            <Box flexDirection="column">
              {chunks(hit.snippet).map(part => (
                <Text wrap="wrap">{part}</Text>
              ))}
            </Box>,
          )
        : null}
      {search && !hit?.snippet
        ? card(
            p.els,
            C.search,
            '🔍 What the search gave Claude about this page',
            <Box flexDirection="column">
              <Text wrap="wrap">{`Only its title and address, in the list of results: "${hit?.title ?? title}".`}</Text>
              {p.modelSaw && searchSummary(p.modelSaw.text) ? (
                <Box flexDirection="column" marginTop={1}>
                  <Text dimColor wrap="wrap">
                    The search's own summary of all its results, as Claude read it (Claude Code's record, verbatim):
                  </Text>
                  {chunks(searchSummary(p.modelSaw.text).slice(0, TEXT_PREVIEW)).map(part => (
                    <Text wrap="wrap">{part}</Text>
                  ))}
                  {searchSummary(p.modelSaw.text).length > TEXT_PREVIEW ? <Text dimColor>… the full text is in the search's row.</Text> : null}
                </Box>
              ) : null}
            </Box>,
          )
        : null}
      {readerBody(p, { key, url: page.url })}
    </Box>
  )
}

export function DetailView(p: DetailProps) {
  return p.item.kind === 'search' ? searchDetail(p) : fetchDetail(p)
}
