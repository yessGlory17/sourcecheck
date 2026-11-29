// The page as Claude read it: the text WebFetch handed the model, taken
// apart into reader blocks. Nothing is fetched: Claude Code's WebFetch puts
// the page's own text (as Markdown) in its result, between
// <fetched-web-content> tags, under a line saying how much of the page that is:
//
//   Fetched <url> from a … source (HTTP 200 OK, text/html, 276464 characters,
//   truncated to the first 39956, then a model-extracted summary of the rest;
//   the final 136508 characters were not read — …).
//   <fetched-web-content>
//   …the page's text, verbatim…
//   [The verbatim page text stops here, 39956 of 276464 characters in; … What
//   follows is a model-extracted summary, … of the remaining 236508 characters …]
//   …the summary…
//   </fetched-web-content>
//
// The format is Claude Code's own and not a promise: anything else (a summary
// alone, an error message) reads as "no page text". The text is the page's,
// so it is untrusted: links read as their text alone; pictures keep their
// address (http(s) only).
// Pure; no I/O. Every pattern here is linear in the text it reads.

import type { Block, Readable } from './readable'
import { escapeMd } from './readable'

const OPEN = '<fetched-web-content>'
const CLOSE = '</fetched-web-content>'
/** Claude Code's line between the page's verbatim text and the model's summary of the rest. */
const SPLIT = /\n?\[The verbatim page text stops here[^\]\n]{0,800}\]\n?/g
const LENGTH_CUT = /\n?\[Content truncated due to length\.{3}\]\n?/g

/** What WebFetch handed the model, taken apart. */
export type FetchedText = {
  /** The page's own text, as Markdown. */
  verbatim: string
  /** The model's summary of the part past the verbatim text, if the page was longer. */
  summary?: string
  /** The page's length in characters, as WebFetch counted it. */
  total?: number
  /** Characters read word for word. */
  read?: number
  /** Characters at the end not read at all. */
  unread?: number
  /** WebFetch cut the text for length (no summary of the rest). */
  isCut: boolean
}

const numberAfter = (text: string, re: RegExp): number | undefined => {
  const m = text.match(re)
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) ? n : undefined
}

/** The page text in a WebFetch result, or undefined when the model got none (a summary alone, an error). */
export function parseFetched(text: string): FetchedText | undefined {
  const open = text.indexOf(OPEN)
  if (open < 0) return undefined
  const head = text.slice(0, open)
  const close = text.lastIndexOf(CLOSE)
  let body = text.slice(open + OPEN.length, close > open ? close : undefined)
  let summary: string | undefined
  // The last split line is Claude Code's (a page may quote the phrase above it).
  let last: RegExpExecArray | undefined
  for (const m of body.matchAll(SPLIT)) last = m as RegExpExecArray
  if (last) {
    summary = body.slice(last.index + last[0].length).trim() || undefined
    body = body.slice(0, last.index)
  }
  const isCut = body.includes('[Content truncated due to length...]')
  body = body.replace(LENGTH_CUT, '\n')
  return {
    verbatim: body.replace(/^\s*\n/, ''),
    summary,
    total: numberAfter(head, /,\s*(\d+) characters/),
    read: numberAfter(head, /truncated to the first (\d+)/),
    unread: numberAfter(head, /the final (\d+) characters were not read/),
    isCut,
  }
}

// ---------------------------------------------------------------- links and pictures

/** An address in the page made absolute; http(s) only, never an in-page anchor. */
export function safeHref(href: string, base: string | undefined): string | undefined {
  // Turndown escapes the parentheses in an address (`Miami_\\(Florida\\)`).
  const raw = href.trim().replace(/^<|>$/g, '').replace(/\\([()])/g, '$1')
  if (raw === '' || raw.startsWith('#')) return undefined
  try {
    const url = base ? new URL(raw, base) : new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

/** A link's or picture's target: a URL with at most one level of parentheses (Wikipedia's), and an optional "title". */
const TARGET = String.raw`\(\s*(<[^<>\n]{0,2000}>|[^()\s]{0,2000}(?:\([^()\s]{0,500}\)[^()\s]{0,500})*)(?:\s+"[^"\n]{0,500}")?\s*\)`
/** A label: escaped characters or anything but brackets, bounded. */
const LABEL = String.raw`((?:\\.|[^\[\]\\]){0,500})`
const IMAGE_RE = new RegExp(String.raw`!\[${LABEL}\]${TARGET}`, 'g')
const LINK_RE = new RegExp(String.raw`\[${LABEL}\]${TARGET}`, 'g')
/** A reference definition (`[1]: https://…`): the Markdown would honor it as a link target. */
const REF_DEF = /^ {0,3}\[[^\]\n]{1,200}\]:\s*\S+.*$/gm
const AUTOLINK = /<([a-z][a-z0-9+.-]{1,30}:[^<>\s]{0,2000})>/gi
const HTML_TAG = /<\/?[a-z][a-z0-9-]{0,30}(?:\s[^<>]{0,500})?\/?>/gi

/** Icons, logos, avatars, tracking pixels, sprites: not content. */
const DECOR = /(?:^|[\/_.-])(logo|icon|avatar|sprite|badge|emoji|gravatar|pixel|spacer|blank|1x1|tracking|share|social|ads?|shard\d*)(?:[\/_.-]|$)/i

export type Picture = { src: string; alt: string }

/** A picture worth a caption: not decoration, not an SVG mark, not a thumbnail under 100 px. */
function isContentPicture(src: string): boolean {
  const path = new URL(src).pathname
  return !DECOR.test(path) && !/\.svg(\.png)?$/i.test(path) && !/\/\d{1,2}px-[^/]*$/.test(path)
}

/** A caption for a picture with no alt: its file name, readable (extension and build hash dropped). */
function captionOf(src: string): string {
  try {
    const file = decodeURIComponent(new URL(src).pathname.split('/').pop() ?? '')
    // The name before its first dot: what follows is an extension or a build hash.
    return (file.replace(/^\d+px-/, '').split('.')[0] ?? '')
      .replace(/[_-]+/g, ' ')
      .trim()
  } catch {
    return ''
  }
}

/**
 * One block's Markdown made safe and its pictures taken out: links reduced
 * to their text, citation marks dropped, raw HTML removed.
 */
export function cleanInline(md: string, base: string | undefined, pictures: Picture[]): { md: string; linkChars: number; links: number; anchors: number } {
  let links = 0
  let linkChars = 0
  let anchors = 0
  // Control characters out (they would also clash with the link placeholders below).
  let out = md.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(HTML_TAG, '')
  out = out.replace(IMAGE_RE, (_, alt: string, target: string) => {
    const src = safeHref(target, base)
    if (src && isContentPicture(src)) pictures.push({ src, alt: alt.replace(/\\(.)/g, '$1').trim() })
    return ''
  })
  // Links become placeholders until the leftovers are cleared, so the clearing never touches a whole link.
  const kept: string[] = []
  // A link reads as its text: no link leaves the page (pictures keep their address).
  out = out.replace(LINK_RE, (_, label: string, target: string) => {
    const text = label.replace(/\s+/g, ' ').trim()
    // A citation mark ([12]) or an empty label: nothing to read.
    if (!text || /^\\?\[[\w\s]{1,6}\\?\]$/.test(text)) return ''
    links++
    if (target.trim().startsWith('#')) anchors++
    linkChars += text.replace(/\\(.)/g, '$1').length
    kept.push(text)
    return `\u0001${kept.length - 1}\u0002`
  })
  // What is left of a link split over blocks (one around a picture): its lone `[`, its `](target)` tail.
  out = out.replace(/\]\((?:\\[()]|[^()\s]){0,2000}\)/g, '').replace(/(^|\s)[\[\]]+(?=\s|$)/g, '$1')
  out = out.replace(AUTOLINK, (_, target: string) => escapeMd(target))
  // No link is drawn, so no bracket is left to make one: a link too long for the patterns above
  // (a 2,100-character target) or a reference-style one stays text too.
  // A bracket after an even run of backslashes is a live one (`\\[` is a backslash, then a bracket): escape it.
  // Angle brackets the same way: a tag too long for HTML_TAG above (or an autolink) must not reach the Markdown as markup.
  out = out.replace(/(\\*)([[\]<>])/g, (_, slashes: string, mark: string) => (slashes.length % 2 === 0 ? `${slashes}\\${mark}` : `${slashes}${mark}`))
  out = out.replace(/\u0001(\d+)\u0002/g, (_, i: string) => kept[Number(i)] ?? '')
  return { md: out, linkChars, links, anchors }
}

/** Plain text of inline Markdown: marks dropped, escapes undone. */
export function plainOf(md: string): string {
  return md
    .replace(LINK_RE, (_, label: string) => label)
    .replace(/[*_~`]+/g, '')
    .replace(/\\(.)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------------------- blocks

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/
const ATX = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const SETEXT = /^ {0,3}(=+|-+)\s*$/
const BULLET = /^(\s*)([*+-]|\d{1,9}[.)])\s+(.*)$/
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/
const ROW = /^\s*\|.*\|\s*$/
const ROW_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

type Raw = { kind: Block['kind']; md: string; depth?: number; lang?: string; isRow?: boolean; isHeaderRow?: boolean; isQuote?: boolean }

/** Markdown to raw blocks: headings, paragraphs, list items, fences, table rows, quotes. */
function splitBlocks(md: string): Raw[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  const out: Raw[] = []
  let para: string[] = []
  let isQuote = false
  const flush = () => {
    const text = para.join(' ').trim()
    if (text) out.push({ kind: 'p', md: text, isQuote })
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!
    const quote = /^ {0,3}>\s?/.exec(line)
    if (quote) line = line.slice(quote[0].length)
    if (Boolean(quote) !== isQuote) flush()
    isQuote = Boolean(quote)
    const fence = FENCE.exec(line)
    if (fence) {
      flush()
      const mark = fence[1]!
      const body: string[] = []
      while (++i < lines.length && !lines[i]!.trimStart().startsWith(mark)) body.push(lines[i]!)
      out.push({ kind: 'pre', md: body.join('\n'), lang: fence[2] || undefined, isQuote })
      continue
    }
    if (line.trim() === '') {
      flush()
      continue
    }
    const atx = ATX.exec(line)
    if (atx) {
      flush()
      out.push({ kind: atx[1]!.length === 1 ? 'h1' : atx[1]!.length === 2 ? 'h2' : 'h3', md: atx[2]!, isQuote })
      continue
    }
    // "Title\n-----": the paragraph above is a heading.
    if (para.length && SETEXT.exec(line)) {
      const text = para.join(' ').trim()
      para = []
      out.push({ kind: line.trim().startsWith('=') ? 'h1' : 'h2', md: text, isQuote })
      continue
    }
    if (RULE.test(line)) {
      flush()
      continue
    }
    if (ROW.test(line)) {
      flush()
      if (ROW_SEP.test(line)) {
        const prev = out[out.length - 1]
        if (prev?.isRow) prev.isHeaderRow = true
        continue
      }
      out.push({ kind: 'p', md: line.trim(), isRow: true, isQuote })
      continue
    }
    const bullet = BULLET.exec(line)
    if (bullet) {
      flush()
      const indent = bullet[1]!.replace(/\t/g, '    ').length
      out.push({ kind: 'li', md: bullet[3]!.replace(/^(?:[*+-]\s+)+/, ''), depth: Math.min(4, Math.floor(indent / 3)), isQuote })
      continue
    }
    // A line under a list item, indented: the item goes on.
    const prev = out[out.length - 1]
    if (!para.length && prev?.kind === 'li' && /^\s{2,}\S/.test(line)) {
      prev.md = `${prev.md} ${line.trim()}`
      continue
    }
    para.push(line.trim())
  }
  flush()
  return out
}

/** A link label split over lines (Wikipedia's contents list): one line, so the link stays one. */
const joinLabels = (md: string): string => md.replace(/\[((?:\\.|[^\[\]\\]){0,300})\]\(/g, (_, label: string) => `[${label.replace(/\s+/g, ' ').trim()}](`)

/** At most this many pictures per page; the rest are left out. */
export const MAX_PICTURES = 24

/**
 * The page's Markdown as reader blocks, its menus left out: a block that is
 * mostly links (a menu, a list of languages, a contents list), and runs of
 * short label-like lines ("Main menu", "Buy Now"), are not the article.
 */
export function markdownToBlocks(md: string, base: string | undefined, options: { isQuote?: boolean } = {}): Block[] {
  const blocks: Block[] = []
  const seen = new Set<string>()
  let pictureCount = 0
  // Reference definitions go: Markdown would honor them as link targets, with any scheme.
  for (const raw of splitBlocks(joinLabels(md.replace(REF_DEF, '')))) {
    if (raw.kind === 'pre') {
      if (raw.md.trim()) blocks.push({ kind: 'pre', text: raw.md, lang: raw.lang, isQuote: raw.isQuote || options.isQuote })
      continue
    }
    const pictures: Picture[] = []
    const clean = cleanInline(raw.md, base, pictures)
    const text = plainOf(clean.md)
    // Mostly links (a menu, languages), or a short line pointing inside the page (a contents entry).
    const isMenu =
      !raw.isRow && clean.links > 0 && text.length > 0 && ((clean.linkChars / text.length >= 0.6 && text.length < 600) || (clean.anchors > 0 && text.length < 80))
    if (text && !isMenu) {
      blocks.push({
        kind: raw.kind,
        text,
        md: clean.md.trim(),
        depth: raw.depth,
        isRow: raw.isRow,
        isHeaderRow: raw.isHeaderRow,
        isQuote: raw.isQuote || options.isQuote,
      })
    }
    // A strip of three or more unnamed pictures is decoration (sprites, a gallery's chrome).
    const named = pictures.filter(pic => pic.alt || pictures.length < 3)
    for (const pic of named) {
      if (seen.has(pic.src) || pictureCount >= MAX_PICTURES) continue
      seen.add(pic.src)
      pictureCount++
      blocks.push({ kind: 'img', text: pic.alt || captionOf(pic.src) || 'image', src: pic.src })
    }
  }
  return dropLabelRuns(blocks)
}

/** A short line that reads as a label, not a sentence: a paragraph or sub-heading (list items are left alone). */
const isLabel = (b: Block): boolean =>
  (b.kind === 'p' || b.kind === 'h2' || b.kind === 'h3') && !b.isRow && !b.isQuote && b.text.length < 32 && !/[.!?:;,]$/.test(b.text)

/**
 * Runs of three or more label-like lines (pictures between them do not end a
 * run): navigation, buttons, footers. The labels go; the pictures stay.
 */
function dropLabelRuns(blocks: Block[]): Block[] {
  const out: Block[] = []
  for (let i = 0; i < blocks.length; ) {
    if (!isLabel(blocks[i]!)) {
      out.push(blocks[i++]!)
      continue
    }
    let end = i
    let labels = 0
    while (end < blocks.length && (isLabel(blocks[end]!) || blocks[end]!.kind === 'img')) {
      if (blocks[end]!.kind !== 'img') labels++
      end++
    }
    const run = blocks.slice(i, end)
    out.push(...(labels >= 3 ? run.filter(b => b.kind === 'img') : run))
    i = end
  }
  return out
}

/** The page as Claude read it, in reader blocks; undefined when WebFetch gave the model no page text. */
export function readableFromFetch(text: string, url: string | undefined): (Readable & { fetched: FetchedText }) | undefined {
  const fetched = parseFetched(text)
  if (!fetched) return undefined
  // Turndown's first line is the page's <title>.
  const firstBreak = fetched.verbatim.search(/\n/)
  const firstLine = (firstBreak < 0 ? fetched.verbatim : fetched.verbatim.slice(0, firstBreak)).trim()
  const hasTitleLine = firstLine !== '' && !/^[#*>|!\[-]/.test(firstLine) && firstLine.length <= 200
  const title = hasTitleLine ? plainOf(firstLine) : ''
  const body = hasTitleLine ? fetched.verbatim.slice(firstBreak < 0 ? fetched.verbatim.length : firstBreak) : fetched.verbatim
  const blocks = markdownToBlocks(body, url)
  if (fetched.summary) {
    const { total, read, unread } = fetched
    const summarized = total !== undefined && read !== undefined ? total - read - (unread ?? 0) : undefined
    const what = summarized !== undefined && summarized > 0 ? `the next ${summarized.toLocaleString('en-US')} characters` : 'the rest'
    const tail = unread ? `; the last ${unread.toLocaleString('en-US')} were not read at all` : ''
    const note = `The page's own text stops here. What follows is not the page: it is a model-written summary of ${what}${tail}.`
    blocks.push({ kind: 'p', text: note, md: `*${escapeMd(note)}*` })
    blocks.push(...markdownToBlocks(fetched.summary, url, { isQuote: true }))
  }
  return { title, blocks, textLength: blocks.reduce((n, b) => n + b.text.length, 0), fetched }
}

/** The tree's ✎ line for a record holding page text: what Claude read, in a few words; undefined for any other record. */
export function fetchedGist(text: string | undefined): string | undefined {
  if (!text) return undefined
  const fetched = parseFetched(text)
  if (!fetched) return undefined
  const n = (x: number) => x.toLocaleString('en-US')
  if (fetched.read !== undefined && fetched.total !== undefined) return `the page's own text, its first ${n(fetched.read)} of ${n(fetched.total)} characters, then a summary`
  return fetched.total !== undefined ? `the page's own text · ${n(fetched.total)} characters` : "the page's own text"
}
