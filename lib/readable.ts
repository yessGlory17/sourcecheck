// HTML -> reader-mode text. Zero dependencies: a small tolerant tag parser
// builds a light tree, chrome (nav, header, footer, ...) is dropped, the
// main content root is chosen (article/main, else the densest paragraph
// container), and the root is flattened into blocks.
//
// The HTML is a stranger's: every step is linear in its length (scanners
// built on indexOf, never a lazy `[\s\S]*?` regex that rescans from each
// unclosed tag), nesting is capped, and links come out as their text alone
// (pictures keep their address, nothing else does).

export type BlockKind = 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'pre' | 'img'
/**
 * One block of the page. `text` is plain (for scoring and search); `md` is the
 * same block as Markdown, inline marks kept (bold, italic, code, links,
 * images as placeholders). `isRow` marks a table row, `lang` a code block's
 * language, `depth` a list item's nesting, `isQuote` a block inside a quote.
 */
export type Block = {
  kind: BlockKind
  text: string
  md?: string
  isRow?: boolean
  isHeaderRow?: boolean
  lang?: string
  depth?: number
  isQuote?: boolean
  /** An image block's absolute source; `text` is its alt. */
  src?: string
}
export type Readable = {
  title: string
  blocks: Block[]
  textLength: number
  /** A video page (or a page with no text of its own) shown from its Open Graph card: never "empty". */
  isMedia?: boolean
}

/** A page's Open Graph / Twitter card: what a link preview shows. */
export type PageMeta = { title?: string; description?: string; image?: string; type?: string; video?: string; siteName?: string }

export const MAX_HTML_BYTES = 2 * 1024 * 1024

type Node = {
  tag: string
  attrs: string
  children: (Node | string)[]
  parent?: Node
  /** How deep in the tree: capped at MAX_DEPTH. */
  depth?: number
  /** The attributes read once, lower-cased names (see attr). */
  attrMap?: Map<string, string>
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
/** Elements whose content is not text to read: dropped whole, content and all. */
const RAW_DROP = ['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'canvas', 'math', 'object']
/** Deeper than this, elements still parse but nest no further: the tree walks stay shallow. */
const MAX_DEPTH = 200
/** A tag longer than this (an unclosed quote) ends at its first '>' instead. */
const MAX_TAG = 100_000

/** ASCII lower case, length kept: indexes into it are indexes into the text. */
const lowerAscii = (text: string): string => text.replace(/[A-Z]+/g, c => c.toLowerCase())

/** Whether `lower[at..]` starts a tag named `name` (the name ends there). */
function isTagAt(lower: string, at: number, name: string): boolean {
  if (!lower.startsWith(name, at)) return false
  const next = lower.charCodeAt(at + name.length)
  return !((next >= 97 && next <= 122) || (next >= 48 && next <= 57) || next === 45)
}

/**
 * Each `<name …>…</name>` of `html` handed to `replace(attrs, inner)`, in
 * order, in one pass. `inner` is undefined for an element never closed (its
 * opening tag alone is replaced, or with `dropOpenEnd` the rest of the text).
 */
function replaceElements(
  html: string,
  names: readonly string[],
  replace: (name: string, attrs: string, inner: string | undefined) => string,
  options: { dropOpenEnd?: boolean } = {},
): string {
  const lower = lowerAscii(html)
  // The next `</name` at or past a point: remembered, so unclosed elements never rescan to the end.
  const closes = new Map<string, number>()
  const closeFrom = (name: string, from: number): number => {
    const known = closes.get(name)
    if (known !== undefined && (known < 0 || known >= from)) return known
    const found = lower.indexOf(`</${name}`, from)
    closes.set(name, found)
    return found
  }
  let out = ''
  let from = 0
  let at = lower.indexOf('<', 0)
  while (at >= 0) {
    const name = names.find(n => isTagAt(lower, at + 1, n))
    if (!name) {
      at = lower.indexOf('<', at + 1)
      continue
    }
    const end = lower.indexOf('>', at)
    if (end < 0) break
    const attrs = html.slice(at + 1 + name.length, end)
    const close = closeFrom(name, end + 1)
    if (close < 0) {
      if (options.dropOpenEnd) {
        out += html.slice(from, at) + replace(name, attrs, undefined)
        return out
      }
      out += html.slice(from, at) + replace(name, attrs, undefined)
      from = end + 1
      at = lower.indexOf('<', from)
      continue
    }
    const closeEnd = lower.indexOf('>', close)
    const after = closeEnd < 0 ? html.length : closeEnd + 1
    out += html.slice(from, at) + replace(name, attrs, html.slice(end + 1, close))
    from = after
    at = lower.indexOf('<', from)
  }
  return out + html.slice(from)
}

/** The text with its <!-- comments --> out; an unclosed one takes the rest. */
function stripComments(html: string): string {
  let out = ''
  let from = 0
  for (let at = html.indexOf('<!--'); at >= 0; at = html.indexOf('<!--', from)) {
    out += html.slice(from, at)
    const end = html.indexOf('-->', at + 4)
    if (end < 0) return out
    from = end + 3
  }
  return out + html.slice(from)
}

/** The first element named `name`: its content, or undefined. */
function firstInner(html: string, lower: string, name: string): string | undefined {
  for (let at = lower.indexOf(`<${name}`); at >= 0; at = lower.indexOf(`<${name}`, at + 1)) {
    if (!isTagAt(lower, at + 1, name)) continue
    const end = lower.indexOf('>', at)
    if (end < 0) return undefined
    const close = lower.indexOf(`</${name}`, end + 1)
    return close < 0 ? undefined : html.slice(end + 1, close)
  }
  return undefined
}

/** Each opening tag `<name …>` of the text, whole, in one pass (meta and link tags). */
function* tagsNamed(html: string, name: string): Generator<string> {
  const lower = lowerAscii(html)
  for (let at = lower.indexOf(`<${name}`); at >= 0; ) {
    const end = lower.indexOf('>', at)
    if (end < 0) return
    if (isTagAt(lower, at + 1, name)) yield html.slice(at, end + 1)
    at = lower.indexOf(`<${name}`, end + 1)
  }
}
const DROP = new Set(['nav', 'footer', 'aside', 'form', 'button', 'select', 'dialog', 'menu', 'video', 'audio', 'head', 'textarea', 'label', 'option'])
const CHROME_HINT = /(?:^|[\s_-])(nav|navbar|navigation|menu|dropdown|portlet|interlanguage|sidebar|breadcrumbs?|cookies?|consent|share|sharing|social|related|newsletter|subscribe|promo|advert|ads?|banner|masthead|site-header|site-footer|footer|comments?|popup|modal|skip)(?:[\s_-]|$)/i
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'body', 'html', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'details', 'summary', 'caption', 'address', 'center'])
// Opening one of these closes an open <p>.
const CLOSES_P = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'blockquote', 'ul', 'ol', 'table', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'dl', 'details'])

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·',
  copy: '©', reg: '®', trade: '™', deg: '°', times: '×', divide: '÷', euro: '€', pound: '£', yen: '¥',
  cent: '¢', sect: '§', para: '¶', shy: '', zwj: '', zwnj: '', thinsp: ' ', ensp: ' ', emsp: ' ',
  rarr: '→', larr: '←', uarr: '↑', darr: '↓', harr: '↔', minus: '−', plusmn: '±', frac12: '½',
  ccedil: 'ç', Ccedil: 'Ç', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', auml: 'ä', Auml: 'Ä',
  eacute: 'é', Eacute: 'É', egrave: 'è', agrave: 'à', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú',
  ntilde: 'ñ', szlig: 'ß', scedil: 'ş', Scedil: 'Ş', gbreve: 'ğ', Gbreve: 'Ğ', inodot: 'ı', Idot: 'İ',
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    const value = ENTITIES[name] ?? ENTITIES[name.toLowerCase()]
    return value ?? whole
  })
}

/**
 * Where the tag opened at `at` ends: the first '>' outside a quoted value
 * (a quote opens a value only right after '=', so a stray one does not
 * swallow the page). -1 when the text ends first.
 */
function tagEnd(html: string, at: number, scan: { plainUntil: number }): number {
  // Inside a stretch an earlier tag's quote scan already gave up on, quotes are not followed again:
  // each character is scanned for quotes at most once, so the parse stays linear.
  if (at < scan.plainUntil) return html.indexOf('>', at)
  const limit = Math.min(html.length, at + MAX_TAG)
  let afterEq = false
  for (let k = at + 1; k < limit; k++) {
    const c = html.charCodeAt(k)
    if (c === 62) return k // >
    if ((c === 34 || c === 39) && afterEq) {
      const close = html.indexOf(String.fromCharCode(c), k + 1)
      if (close < 0 || close >= limit) break
      k = close
      afterEq = false
      continue
    }
    if (c === 61) afterEq = true // =
    else if (c !== 32 && c !== 9 && c !== 10 && c !== 13) afterEq = false
  }
  // An unclosed quote, or a tag past MAX_TAG: it ends at its first '>'.
  scan.plainUntil = limit
  return html.indexOf('>', at)
}

function parse(html: string): Node {
  const root: Node = { tag: '#root', attrs: '', children: [], depth: 0 }
  let current = root
  const close = (tag: string): void => {
    let node: Node | undefined = current
    while (node && node !== root && node.tag !== tag) node = node.parent
    if (node && node !== root) current = node.parent ?? root
  }
  let last = 0
  const scan = { plainUntil: 0 }
  let at = html.indexOf('<')
  while (at >= 0 && at < html.length) {
    const next = html.charCodeAt(at + 1)
    const isClose = next === 47 // /
    const nameStart = isClose ? at + 2 : at + 1
    const first = html.charCodeAt(nameStart)
    const isLetter = (first >= 65 && first <= 90) || (first >= 97 && first <= 122)
    if (next === 33 || next === 63) {
      // <!doctype …>, <![CDATA[ …>, <?xml …?>: skipped (comments are gone already).
      const end = html.indexOf('>', at)
      if (end < 0) break
      if (at > last) current.children.push(html.slice(last, at))
      last = end + 1
      at = html.indexOf('<', last)
      continue
    }
    if (!isLetter) {
      at = html.indexOf('<', at + 1)
      continue
    }
    const end = tagEnd(html, at, scan)
    // A tag the text never closes: the rest is not read.
    if (end < 0) break
    let nameEnd = nameStart
    while (nameEnd < end) {
      const c = html.charCodeAt(nameEnd)
      if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45)) break
      nameEnd++
    }
    if (at > last) current.children.push(html.slice(last, at))
    last = end + 1
    at = html.indexOf('<', last)
    const name = html.slice(nameStart, nameEnd).toLowerCase()
    if (isClose) {
      close(name)
      continue
    }
    if (current.tag === 'p' && CLOSES_P.has(name)) current = current.parent ?? root
    if (name === 'li') {
      // An open <li> in the same list ends at the next one.
      let node: Node | undefined = current
      while (node && node !== root && node.tag !== 'ul' && node.tag !== 'ol') {
        if (node.tag === 'li') {
          current = node.parent ?? root
          break
        }
        node = node.parent
      }
    }
    const attrs = html.slice(nameEnd, end)
    const depth = (current.depth ?? 0) + 1
    const node: Node = { tag: name, attrs, children: [], parent: current, depth }
    current.children.push(node)
    if (!VOID.has(name) && !attrs.trimEnd().endsWith('/') && depth < MAX_DEPTH) current = node
  }
  if (last < html.length && at < 0) current.children.push(html.slice(last))
  return root
}

/** A tag's attributes, read once: name (lower case) -> value, in one pass. */
function attrsOf(text: string): Map<string, string> {
  const map = new Map<string, string>()
  const n = text.length
  let k = 0
  const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 47
  while (k < n) {
    while (k < n && isSpace(text.charCodeAt(k))) k++
    const start = k
    while (k < n && !isSpace(text.charCodeAt(k)) && text[k] !== '=') k++
    const name = text.slice(start, k).toLowerCase()
    while (k < n && isSpace(text.charCodeAt(k)) && text.charCodeAt(k) !== 47) k++
    let value = ''
    if (text[k] === '=') {
      k++
      while (k < n && isSpace(text.charCodeAt(k)) && text.charCodeAt(k) !== 47) k++
      const q = text[k]
      if (q === '"' || q === "'") {
        const close = text.indexOf(q, k + 1)
        value = text.slice(k + 1, close < 0 ? n : close)
        k = close < 0 ? n : close + 1
      } else {
        const v = k
        while (k < n && !isSpace(text.charCodeAt(k)) && text[k] !== '>') k++
        value = text.slice(v, k)
      }
    }
    if (name && !map.has(name)) map.set(name, value)
    if (k === start) k++
  }
  return map
}

function attr(node: Node, name: string): string {
  node.attrMap ??= attrsOf(node.attrs)
  return node.attrMap.get(name) ?? ''
}

function within(node: Node, tags: Set<string>): boolean {
  for (let up = node.parent; up; up = up.parent) if (tags.has(up.tag)) return true
  return false
}

const CONTENT = new Set(['article', 'main'])

function isChrome(node: Node): boolean {
  if (DROP.has(node.tag)) return true
  if (/(?:^|\s)hidden(?:\s|=|\/|$)/i.test(node.attrs)) return true
  if (/aria-hidden\s*=\s*["']?true/i.test(node.attrs)) return true
  const role = attr(node, 'role').toLowerCase()
  if (['navigation', 'banner', 'contentinfo', 'complementary', 'search', 'dialog'].includes(role)) return true
  if (node.tag === 'header' && !within(node, CONTENT)) return true
  if (node.tag !== 'article' && node.tag !== 'main' && node.tag !== 'body' && node.tag !== 'html') {
    const hint = `${attr(node, 'class')} ${attr(node, 'id')}`
    if (hint.trim() !== '' && CHROME_HINT.test(hint) && !/(?:^|[\s_-])(content|article|post|entry|main)(?:[\s_-]|$)/i.test(hint)) {
      return true
    }
  }
  return false
}

function prune(node: Node): void {
  node.children = node.children.filter(child => typeof child === 'string' || !isChrome(child))
  for (const child of node.children) if (typeof child !== 'string') prune(child)
}

function textOf(node: Node): string {
  let out = ''
  for (const child of node.children) out += typeof child === 'string' ? child : ` ${textOf(child)} `
  return out
}

/** A node's text length, whitespace runs counted once: each node measured once, however deep the nesting. */
const lengths = new WeakMap<Node, number>()
function textLength(node: Node): number {
  const known = lengths.get(node)
  if (known !== undefined) return known
  let n = 0
  for (const child of node.children) n += typeof child === 'string' ? child.replace(/\s+/g, ' ').length : textLength(child) + 1
  lengths.set(node, n)
  return n
}

function walk(node: Node, visit: (n: Node) => void): void {
  visit(node)
  for (const child of node.children) if (typeof child !== 'string') walk(child, visit)
}

function pickRoot(root: Node): Node {
  const articles: Node[] = []
  const mains: Node[] = []
  walk(root, n => {
    if (n.tag === 'article') articles.push(n)
    else if (n.tag === 'main' || attr(n, 'role').toLowerCase() === 'main') mains.push(n)
  })
  const longest = (list: Node[]): Node | undefined =>
    list
      .map(n => ({ n, len: textLength(n) }))
      .filter(x => x.len > 200)
      .sort((a, b) => b.len - a.len)[0]?.n
  // Several articles (a listing page): the containing main wins if it has one.
  const article = articles.length === 1 ? longest(articles) : undefined
  const chosen = article ?? longest(mains) ?? longest(articles)
  if (chosen) return chosen
  // Densest paragraph container: each <p>'s length counts for its parent, half for the grandparent.
  const scores = new Map<Node, number>()
  walk(root, n => {
    if (n.tag !== 'p' && n.tag !== 'pre') return
    const len = textLength(n)
    if (len < 25) return
    const parent = n.parent
    if (parent) scores.set(parent, (scores.get(parent) ?? 0) + len)
    const grand = parent?.parent
    if (grand) scores.set(grand, (scores.get(grand) ?? 0) + len / 2)
  })
  let best: Node | undefined
  let bestScore = 0
  for (const [n, score] of scores) {
    if (score > bestScore) {
      best = n
      bestScore = score
    }
  }
  if (best) return best
  let body: Node | undefined
  walk(root, n => {
    if (!body && n.tag === 'body') body = n
  })
  return body ?? root
}

const squash = (text: string): string => decodeEntities(text).replace(/[\s ]+/g, ' ').trim()

/** Escapes Markdown's marks in plain text so it draws as written. */
export function escapeMd(text: string): string {
  return text
    .replace(/([\\`*_[\]<>|~])/g, '\\$1')
    .replace(/^(\s*)([#>+-])/, '$1\\$2')
    .replace(/^(\s*\d+)\./, '$1\\.')
}

const squashMd = (md: string): string =>
  md
    .replace(/[\s ]+/g, ' ')
    .trim()

/** Text of a node exactly as written (for <pre>): no spaces added between children. */
function rawText(node: Node): string {
  let out = ''
  for (const child of node.children) out += typeof child === 'string' ? child : child.tag === 'br' ? '\n' : rawText(child)
  return out
}

function absolute(href: string, base: string | undefined): string | undefined {
  const raw = decodeEntities(href.trim())
  if (raw === '' || raw.startsWith('#') || /^(javascript|data|mailto|tel):/i.test(raw)) return undefined
  try {
    const url = base ? new URL(raw, base) : new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

const escAttr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** YouTube's video id in an embed or watch URL. */
export function youtubeId(url: string): string | undefined {
  return url.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=|shorts\/)|youtu\.be\/)([\w-]{11})/)?.[1]
}

/**
 * Media the terminal cannot play becomes what it can draw: a YouTube embed
 * its thumbnail, a <video> its poster (both marked as videos, with where to
 * watch); a video with no poster, a Vimeo embed or audio a line saying so.
 * Runs before <iframe>, <video> and <audio> are dropped.
 */
export function rewriteMedia(html: string, base: string | undefined): string {
  const abs = (raw: string) => absolute(raw, base)
  const read = (attrs: string, name: string) => attrsOf(attrs).get(name) ?? ''
  /** The src of the first <source> inside a <video> or <audio>. */
  const sourceIn = (inner: string | undefined): string => {
    for (const tag of tagsNamed(inner ?? '', 'source')) return read(tag.slice('<source'.length, -1), 'src')
    return ''
  }
  return replaceElements(html, ['iframe', 'video', 'audio'], (name, attrs, inner) => {
    if (name === 'iframe') {
      const src = abs(read(attrs, 'src') || read(attrs, 'data-src'))
      if (!src) return ''
      const title = read(attrs, 'title')
      const id = youtubeId(src)
      if (id) {
        return `<img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="${escAttr(`▶ ${title || 'YouTube video'}`)}" width="480" height="360">`
      }
      if (/vimeo\.com|dailymotion\.com|twitch\.tv|loom\.com/i.test(src)) {
        return `<p>▶ ${escAttr(title || 'Embedded video')} (${escAttr(new URL(src).hostname.replace(/^www\./, ''))})</p>`
      }
      return ''
    }
    // An unclosed <video> or <audio>: its opening tag alone goes (the parser drops the rest as chrome).
    if (inner === undefined) return ''
    const source = abs(read(attrs, 'src') || sourceIn(inner))
    if (name === 'video') {
      const poster = abs(read(attrs, 'poster'))
      const label = read(attrs, 'title') || read(attrs, 'aria-label') || 'video'
      if (poster) return `<img src="${escAttr(poster)}" alt="${escAttr(`▶ ${label}`)}" width="640" height="360">`
      return source ? `<p>▶ ${escAttr(label)} (cannot play in the pane)</p>` : ''
    }
    return source ? '<p>♪ audio (cannot play in the pane)</p>' : ''
  })
}

/** Icons, logos, avatars, tracking pixels: not content. */
const DECOR = /(?:^|[\/_.-])(logo|icon|avatar|sprite|badge|emoji|gravatar|pixel|spacer|blank|1x1|tracking|share|social|ads?)(?:[\/_.-]|$)/i

/** The best source of an <img>: src / lazy-load attributes / srcset (about 600 px wide), absolute. */
export function imageSource(node: { attrs: string }, base: string | undefined): string | undefined {
  const get = (name: string) => attr(node as Node, name)
  const srcset = get('srcset') || get('data-srcset') || get('data-lazy-srcset')
  let pick: string | undefined
  if (srcset) {
    const options = srcset
      .split(/,\s+(?=\S)/)
      .map(part => part.trim().split(/\s+/))
      .map(([url, size]) => ({ url: url ?? '', w: Number((size ?? '').replace(/[wx]$/, '')) * (size?.endsWith('x') ? 400 : 1) || 0 }))
      .filter(o => o.url)
      .sort((a, b) => a.w - b.w)
    pick = (options.find(o => o.w >= 600) ?? options[options.length - 1])?.url
  }
  const candidates = [get('data-src'), get('data-lazy-src'), get('data-original'), pick, get('src')]
  for (const raw of candidates) {
    if (!raw || raw.startsWith('data:')) continue
    const url = absolute(raw, base)
    if (url) return url
  }
  return undefined
}

function isContentImage(node: Node, src: string): boolean {
  const w = Number(attr(node, 'width'))
  const h = Number(attr(node, 'height'))
  if ((w && w < 64) || (h && h < 48)) return false
  if (/\.svg(?:$|\?)/i.test(src)) return false
  return !DECOR.test(new URL(src).pathname) && !DECOR.test(attr(node, 'class'))
}

function langOf(node: Node): string | undefined {
  const code = node.children.find((c): c is Node => typeof c !== 'string' && c.tag === 'code')
  const classes = `${attr(node, 'class')} ${code ? attr(code, 'class') : ''}`
  const named = classes.match(/(?:language|lang)-([a-z0-9+#-]{1,16})/i)?.[1]
  const data = attr(node, 'data-lang') || attr(node, 'data-language')
  const lang = named ?? (data || undefined)
  return lang && /^[a-z0-9+#-]{1,16}$/i.test(lang) ? lang.toLowerCase() : undefined
}

function flatten(root: Node, base?: string): Block[] {
  const blocks: Block[] = []
  let inline = ''
  let inlineMd = ''
  let inlineKind: BlockKind = 'p'
  let liDepth = 0
  let quote = 0
  const flush = (): void => {
    const text = squash(inline)
    const md = squashMd(inlineMd)
    if (text !== '' || /▣/.test(md)) {
      const block: Block = { kind: inlineKind, text: text || md, md: md || escapeMd(text) }
      if (inlineKind === 'li') block.depth = liDepth
      if (quote > 0) block.isQuote = true
      blocks.push(block)
    }
    inline = ''
    inlineMd = ''
    inlineKind = 'p'
  }
  const visit = (node: Node, listDepth: number): void => {
    for (const child of node.children) {
      if (typeof child === 'string') {
        inline += child
        inlineMd += escapeMd(decodeEntities(child))
        continue
      }
      const tag = child.tag
      if (tag === 'pre') {
        flush()
        const text = decodeEntities(rawText(child)).replace(/^\n+/, '').trimEnd()
        if (text.trim() !== '') blocks.push({ kind: 'pre', text, lang: langOf(child) })
        continue
      }
      if (/^h[1-6]$/.test(tag)) {
        flush()
        const text = squash(textOf(child))
        const level = Math.min(3, Number(tag[1])) as 1 | 2 | 3
        if (text !== '') blocks.push({ kind: `h${level}`, text, md: escapeMd(text) })
        continue
      }
      if (tag === 'li') {
        flush()
        const outer = liDepth
        liDepth = listDepth
        inlineKind = 'li'
        visit(child, listDepth + 1)
        inlineKind = 'li'
        liDepth = listDepth
        flush()
        liDepth = outer
        continue
      }
      if (tag === 'tr') {
        flush()
        const cellNodes = child.children.filter((c): c is Node => typeof c !== 'string' && (c.tag === 'td' || c.tag === 'th'))
        const cells = cellNodes.map(c => squash(textOf(c)))
        if (cells.some(Boolean)) {
          blocks.push({
            kind: 'p',
            text: cells.filter(Boolean).join(' | '),
            md: `| ${cells.map(c => escapeMd(c) || ' ').join(' | ')} |`,
            isRow: true,
            isHeaderRow: cellNodes.every(c => c.tag === 'th'),
          })
        }
        // Pictures in cells (an infobox's cover art) are lost to textOf: draw them after the row.
        const pictures: Node[] = []
        const collect = (n: Node): void => {
          for (const c of n.children) if (typeof c !== 'string') c.tag === 'img' ? pictures.push(c) : collect(c)
        }
        cellNodes.forEach(collect)
        for (const img of pictures) {
          const src = imageSource(img, base)
          if (src && isContentImage(img, src)) blocks.push({ kind: 'img', text: squash(attr(img, 'alt')), src })
        }
        continue
      }
      if (tag === 'br') {
        inline += '\n'
        inlineMd += ' '
        if (inlineKind !== 'li') flush()
        continue
      }
      if (tag === 'img') {
        const alt = squash(attr(child, 'alt'))
        const src = imageSource(child, base)
        if (src && isContentImage(child, src)) {
          // A picture of the content: a block of its own, drawn in the page.
          flush()
          blocks.push({ kind: 'img', text: alt, src })
        } else if (alt && src) {
          inline += ` ${alt} `
          inlineMd += ` ▣ *image: ${escapeMd(alt)}* `
        }
        continue
      }
      if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
        const text = decodeEntities(textOf(child)).replace(/\s+/g, ' ')
        inline += text
        inlineMd += text.trim() ? `\`${text.replace(/`/g, "'")}\`` : text
        continue
      }
      if (tag === 'strong' || tag === 'b' || tag === 'em' || tag === 'i' || tag === 'cite') {
        const mark = tag === 'strong' || tag === 'b' ? '**' : '*'
        const before = inlineMd.length
        visit(child, listDepth)
        // Marks hug the words: whitespace moves outside, an empty run gets none.
        const content = inlineMd.slice(before)
        const core = content.trim()
        const lead = content.slice(0, content.length - content.trimStart().length)
        const trail = content.slice(content.trimEnd().length)
        inlineMd = inlineMd.slice(0, before) + (core ? `${lead}${mark}${core}${mark}${trail}` : content)
        continue
      }
      // A link reads as its text: no link leaves the page (pictures keep their address).
      if (tag === 'blockquote') {
        flush()
        quote++
        visit(child, listDepth)
        flush()
        quote--
        continue
      }
      const isBlock = BLOCK.has(tag)
      if (isBlock && inlineKind !== 'li') flush()
      visit(child, listDepth)
      if (isBlock && inlineKind !== 'li') flush()
    }
  }
  visit(root, 0)
  flush()
  // Drop consecutive duplicates (repeated teasers) and lone punctuation.
  const seenImages = new Set<string>()
  return blocks.filter((block, i) => {
    if (block.kind === 'img') return block.src !== undefined && !seenImages.has(block.src) && (seenImages.add(block.src), true)
    return (/[\p{L}\p{N}]/u.test(block.text) || /▣/.test(block.md ?? '')) && block.text !== blocks[i - 1]?.text
  })
}

/** A row's cells from its Markdown (`| a | b |`), escaped pipes kept inside their cell. */
const cellsOfRow = (md: string): string[] =>
  md
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map(c => c.trim())

/**
 * A run of table rows as one Markdown table: every row given the widest row's
 * column count (rowspan and colspan leave rows short), so none spills past
 * its cells. A table too wide for `maxWidth` cells would wrap into a jumble
 * in a narrow pane: two columns become a list of `key: value`, more become
 * one line saying so.
 */
export function tableMarkdown(rows: readonly Block[], maxWidth = Infinity): string {
  const cells = rows.map(r => cellsOfRow(r.md ?? `| ${escapeMd(r.text)} |`))
  const cols = Math.max(1, ...cells.map(c => c.length))
  // One column is no table (an infobox's caption rows): plain paragraphs read better than a box.
  if (cols === 1) return cells.map(c => c[0] ?? '').filter(Boolean).join('\n\n')
  const widths = Array.from({ length: cols }, (_, k) => Math.max(3, ...cells.map(c => [...(c[k] ?? '')].length)))
  const natural = widths.reduce((sum, w) => sum + w + 3, 1)
  if (natural > maxWidth) {
    // Two columns (an infobox): its rows as "**key**: value", which wrap cleanly at any width.
    if (cols === 2) return cells.map(([key, value]) => (key && value ? `- **${key}**: ${value}` : `- ${key || value}`)).join('\n')
    return `*▦ A table of ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} × ${cols} columns, too wide for the pane*`
  }
  const line = (c: string[]) => `| ${Array.from({ length: cols }, (_, k) => c[k] || ' ').join(' | ')} |`
  return [line(cells[0]!), `|${' --- |'.repeat(cols)}`, ...cells.slice(1).map(line)].join('\n')
}

/** The blocks as one Markdown document: headings, lists, fences, tables, quotes; tables wider than `maxWidth` cells collapse. */
export function blocksToMarkdown(blocks: readonly Block[], maxWidth = Infinity): string {
  const parts: string[] = []
  let prev: Block | undefined
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!
    if (block.kind === 'img') continue
    if (block.isRow) {
      let end = i
      while (end < blocks.length && blocks[end]!.isRow) end++
      const table = tableMarkdown(blocks.slice(i, end), maxWidth)
      parts.push(parts.length ? `\n\n${table}` : table)
      prev = blocks[end - 1]
      i = end - 1
      continue
    }
    const md = block.md ?? escapeMd(block.text)
    let line: string
    if (block.kind === 'pre') {
      const fence = block.text.includes('```') ? '~~~' : '```'
      line = `${fence}${block.lang ?? ''}\n${block.text}\n${fence}`
    } else if (block.kind === 'h1' || block.kind === 'h2' || block.kind === 'h3') {
      line = `${'#'.repeat(Number(block.kind[1]))} ${md}`
    } else if (block.kind === 'li') {
      line = `${'  '.repeat(block.depth ?? 0)}- ${md}`
    } else line = md
    if (block.isQuote && block.kind !== 'pre') line = line.split('\n').map(l => `> ${l}`).join('\n')
    const tight = prev && prev.kind === 'li' && block.kind === 'li'
    parts.push(tight ? `\n${line}` : parts.length ? `\n\n${line}` : line)
    prev = block
  }
  return parts.join('')
}

/** The page's Open Graph and Twitter card tags. */
export function metaOf(html: string, base: string | undefined): PageMeta {
  const get = (...names: string[]): string | undefined => {
    for (const whole of tagsNamed(html, 'meta')) {
      const tag = { attrs: whole.slice('<meta'.length, -1) } as never
      const name = (attr(tag, 'property') || attr(tag, 'name')).toLowerCase()
      if (names.includes(name)) {
        const content = squash(attr(tag, 'content'))
        if (content) return content
      }
    }
    return undefined
  }
  const image = get('og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src')
  const video = get('og:video:secure_url', 'og:video:url', 'og:video', 'twitter:player')
  return {
    title: get('og:title', 'twitter:title'),
    description: get('og:description', 'twitter:description', 'description'),
    image: image ? absolute(image, base) : undefined,
    type: get('og:type')?.toLowerCase(),
    video: video ? absolute(video, base) : undefined,
    siteName: get('og:site_name'),
  }
}

/** Sites whose pages are a player the terminal cannot run: shown as their card. */
const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|dai\.ly|twitch\.tv|tiktok\.com|kick\.com|rumble\.com|bilibili\.com|loom\.com|streamable\.com|ted\.com)$/i

/**
 * A page drawn from its card: the thumbnail (a YouTube video's own, else the
 * card's image) marked as a video with where to watch, the title, the
 * description, and a line naming the site.
 */
function mediaBlocks(url: string, meta: PageMeta, isVideo: boolean): Block[] {
  const blocks: Block[] = []
  const id = youtubeId(url)
  const picture = id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : meta.image
  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, '')
    } catch {
      return ''
    }
  })()
  if (picture) blocks.push({ kind: 'img', text: `${isVideo ? '▶ ' : ''}${meta.title ?? host}`, src: picture })
  if (meta.title) blocks.push({ kind: 'h1', text: meta.title, md: escapeMd(meta.title) })
  if (meta.description) {
    for (const part of meta.description.split(/\n{2,}/)) {
      const text = part.trim()
      if (text) blocks.push({ kind: 'p', text, md: escapeMd(text) })
    }
  }
  const site = meta.siteName ?? host
  blocks.push({
    kind: 'p',
    text: isVideo ? `${site} video: cannot play in the pane` : `${site}: the page's own text loads with JavaScript`,
    md: isVideo
      ? `*${escapeMd(site)} video: cannot play in the pane.*`
      : `*The page's text loads with JavaScript; the pane shows only its preview card.*`,
  })
  return blocks
}

/** Reader-mode text of an HTML page; `blocks` is empty for a JS-only or empty page. */
export function toReadable(html: string, baseUrl?: string): Readable {
  const source = html.length > MAX_HTML_BYTES ? html.slice(0, MAX_HTML_BYTES) : html
  const uncommented = stripComments(source)
  const titleInner = firstInner(uncommented, lowerAscii(uncommented), 'title')
  const title = titleInner ? squash(titleInner) : ''
  const media = rewriteMedia(uncommented, baseUrl)
  const noRaw = replaceElements(media, RAW_DROP, () => ' ', { dropOpenEnd: true })
  const cleaned = replaceElements(noRaw, ['head'], (_, __, inner) => (inner === undefined ? '' : ' '))
  const tree = parse(cleaned)
  prune(tree)
  const blocks = flatten(pickRoot(tree), baseUrl)
  const textLength = blocks.reduce((sum, block) => sum + block.text.length, 0)
  // A video page, or one whose text is all JavaScript: its card, which every link preview uses.
  const meta = metaOf(source, baseUrl)
  let host = ''
  try {
    host = baseUrl ? new URL(baseUrl).hostname : ''
  } catch {
    // no base
  }
  const isVideo = VIDEO_HOSTS.test(host) || (meta.type ?? '').startsWith('video') || youtubeId(baseUrl ?? '') !== undefined
  if (baseUrl && (isVideo || textLength < 200) && (meta.title || meta.image || meta.description)) {
    const card = mediaBlocks(baseUrl, meta, isVideo)
    return { title: meta.title ?? title, blocks: isVideo ? card : [...card, ...blocks], textLength: card.reduce((n, b) => n + b.text.length, 0) + textLength, isMedia: true }
  }
  return { title, blocks, textLength }
}

/** Plain text (not HTML) to blocks: paragraphs split on blank lines. */
export function textToReadable(text: string): Readable {
  const blocks: Block[] = text
    .slice(0, MAX_HTML_BYTES)
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => ({ kind: 'p' as const, text: part.replace(/[ \t]+/g, ' ') }))
  return { title: '', blocks, textLength: blocks.reduce((s, b) => s + b.text.length, 0) }
}
