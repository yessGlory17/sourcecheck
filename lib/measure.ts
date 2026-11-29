// Estimates how many terminal rows a drawn tree takes at a width, and where
// its keyed Boxes start: the pane scrolls its own content under a fixed
// chrome, so it needs the content's height (where scrolling ends) and the
// rows of keyed parts (to scroll to a highlight). An estimate: wrapping is
// counted by characters (wide characters as two cells), Markdown by its lines.
// It errs a little tall, so the end is always reachable.

type Node = { type?: string; props?: Record<string, unknown>; children?: unknown }

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/**
 * Code points that take no cell: combining marks (Latin, Hebrew points,
 * Arabic harakat and Quranic marks), joiners, variation selectors and the
 * invisible bidi controls.
 */
export function isZeroWidth(c: number): boolean {
  return (
    (c >= 0x300 && c <= 0x36f) ||
    (c >= 0x483 && c <= 0x489) ||
    (c >= 0x591 && c <= 0x5bd) ||
    c === 0x5bf ||
    c === 0x5c1 ||
    c === 0x5c2 ||
    c === 0x5c4 ||
    c === 0x5c5 ||
    c === 0x5c7 ||
    (c >= 0x610 && c <= 0x61a) ||
    (c >= 0x64b && c <= 0x65f) ||
    c === 0x670 ||
    (c >= 0x6d6 && c <= 0x6dc) ||
    (c >= 0x6df && c <= 0x6e4) ||
    c === 0x6e7 ||
    c === 0x6e8 ||
    (c >= 0x6ea && c <= 0x6ed) ||
    (c >= 0x200b && c <= 0x200f) ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2060 && c <= 0x2069) ||
    (c >= 0xfe00 && c <= 0xfe0f) ||
    c === 0xfeff ||
    (c >= 0x1ab0 && c <= 0x1aff) ||
    (c >= 0x1dc0 && c <= 0x1dff) ||
    (c >= 0x20d0 && c <= 0x20ff) ||
    (c >= 0xe0100 && c <= 0xe01ef)
  )
}

/** Cells a string takes: wide (emoji, CJK) characters count two, combining marks and controls none. */
export function cellWidth(text: string): number {
  let w = 0
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0
    if (isZeroWidth(c)) continue
    w += c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x2600 && c <= 0x27bf && c !== 0x27f3)) ? 2 : 1
  }
  return w
}

/** Rows `text` wraps to at `width`, a line at least each. */
export function wrappedRows(text: string, width: number, isTruncated = false): number {
  const w = Math.max(1, width)
  return text.split('\n').reduce((n, line) => n + (isTruncated ? 1 : Math.max(1, Math.ceil(cellWidth(line) / w))), 0)
}

const childrenOf = (node: Node): unknown[] => {
  const c = node.children ?? node.props?.children
  return Array.isArray(c) ? c.flat(Infinity) : c === undefined || c === null || c === false ? [] : [c]
}

/** The text of a Text/Button subtree, nested Texts joined. */
function textOf(node: unknown): string {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  const n = node as Node
  const label = n.props?.label
  if (typeof label === 'string' && childrenOf(n).length === 0) return label
  return childrenOf(n).map(textOf).join('')
}

/** A space prop's value on one side: `side` or its axis or the whole. */
function space(props: Record<string, unknown>, base: string, side: 'Top' | 'Bottom' | 'Left' | 'Right'): number {
  const axis = side === 'Top' || side === 'Bottom' ? 'Y' : 'X'
  const own = props[`${base}${side}`]
  if (typeof own === 'number') return own
  const ax = props[`${base}${axis}`]
  if (typeof ax === 'number') return ax
  return num(props[base])
}

export type Measured = {
  rows: number
  keys: Map<string, number>
  /** Every element's rows, margins included: what `cutToWindow` keeps the layout by. */
  heights: WeakMap<object, number>
}

/** The rows `node` takes at `width` cells, and where each keyed Box in it starts (rows from its top). */
export function measure(node: unknown, width: number): Measured {
  const keys = new Map<string, number>()
  const heights = new WeakMap<object, number>()
  const rows = walk(node, Math.max(1, width), 0, keys, heights)
  return { rows, keys, heights }
}

function walk(node: unknown, width: number, top: number, keys: Map<string, number>, heights: WeakMap<object, number>): number {
  const h = walkInner(node, width, top, keys, heights)
  if (node !== null && typeof node === 'object') heights.set(node, h)
  return h
}

function walkInner(node: unknown, width: number, top: number, keys: Map<string, number>, heights: WeakMap<object, number>): number {
  if (node === null || node === undefined || node === false || node === true) return 0
  if (typeof node === 'string' || typeof node === 'number') return wrappedRows(String(node), width)
  if (Array.isArray(node)) {
    let h = 0
    for (const child of node) h += walk(child, width, top + h, keys, heights)
    return h
  }
  const n = node as Node
  const props = n.props ?? {}
  if (props.display === 'none' || props.position === 'absolute') return 0
  switch (n.type) {
    case 'Text':
    case 'Button':
      return wrappedRows(textOf(n), width, String(props.wrap ?? '').startsWith('truncate'))
    case 'Link':
      return 1
    case 'Raster':
    case 'Image':
      return Math.max(1, num(props.rows))
    case 'Markdown': {
      const text = String(props.text ?? '')
      let h = 0
      let inFence = false
      for (const line of text.split('\n')) {
        if (/^\s*(```|~~~)/.test(line)) {
          inFence = !inFence
          h += 1
          continue
        }
        // Tables and code keep their lines; prose wraps (a little narrower for list markers and quotes).
        h += inFence || /^\s*\|/.test(line) ? 1 : wrappedRows(line.replace(/[*_`]/g, ''), width - 2)
      }
      return h
    }
    case 'Box':
    default: {
      if (typeof props.key === 'string') keys.set(props.key, top)
      const border = props.borderStyle ? 1 : 0
      const mt = space(props, 'margin', 'Top')
      const mb = space(props, 'margin', 'Bottom')
      const pt = space(props, 'padding', 'Top') + border
      const pb = space(props, 'padding', 'Bottom') + border
      const ownWidth = typeof props.width === 'number' ? Math.min(width, props.width) : width
      const inner = Math.max(1, ownWidth - space(props, 'padding', 'Left') - space(props, 'padding', 'Right') - border * 2)
      if (typeof props.height === 'number') return mt + props.height + mb
      const kids = childrenOf(n)
      const gap = num(props.rowGap ?? props.gap)
      let h = 0
      if (props.flexDirection === 'row') {
        for (const kid of kids) h = Math.max(h, walk(kid, inner, top + mt + pt, keys, heights))
      } else {
        kids.forEach((kid, i) => {
          const k = walk(kid, inner, top + mt + pt + h, keys, heights)
          h += k + (i > 0 && k > 0 ? gap : 0)
        })
      }
      return mt + pt + h + pb + mb
    }
  }
}

/** Bidi embedding, override and isolate controls: they would reorder what follows them on the line. */
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/g

/**
 * `text` in exactly `cells` cells: bidi controls removed, cut at the last
 * whole character that fits (a combining mark stays with its letter) with "…",
 * then padded with spaces. A label sized this way never pushes its neighbours,
 * whatever its script.
 */
export function fitCells(text: string, cells: number): string {
  const clean = text.replace(BIDI_CONTROLS, '').replace(/\s+/g, ' ').trim()
  if (cells <= 0) return ''
  if (cellWidth(clean) <= cells) return clean + ' '.repeat(cells - cellWidth(clean))
  let out = ''
  let used = 0
  for (const ch of clean) {
    const w = cellWidth(ch)
    if (used + w > cells - 1) break
    out += ch
    used += w
  }
  out = out.trimEnd()
  used = cellWidth(out)
  return `${out}…${' '.repeat(Math.max(0, cells - used - 1))}`
}

/**
 * The drawing with what lies far outside rows [lo, hi] replaced by empty
 * boxes of the same height: down every column, a child wholly outside the
 * window becomes a spacer, one crossing it is cut the same way inside. The
 * layout (every row's place) stays exactly as measured; only what the
 * surface is handed shrinks.
 */
export function cutToWindow(node: unknown, m: Pick<Measured, 'heights'>, lo: number, hi: number): unknown {
  const spacer = (h: number) => ({ type: 'Box', props: { height: h, flexShrink: 0 }, children: [] })
  const cut = (n: unknown, top: number): unknown => {
    if (n === null || typeof n !== 'object') return n
    if (Array.isArray(n)) {
      let y = top
      return n.map(item => {
        const h = m.heights.get(item as object) ?? 0
        const out = h > 0 && (y + h < lo || y > hi) ? spacer(h) : cut(item, y)
        y += h
        return out
      })
    }
    const node = n as Node
    const props = node.props ?? {}
    if (node.type !== 'Box' || props.flexDirection === 'row' || props.position === 'absolute' || typeof props.height === 'number') return n
    const border = props.borderStyle ? 1 : 0
    let y = top + space(props, 'margin', 'Top') + space(props, 'padding', 'Top') + border
    const gap = num(props.rowGap ?? props.gap)
    const kids = childrenOf(node)
    const out = kids.map((kid, i) => {
      const h = kid !== null && typeof kid === 'object' ? (m.heights.get(kid as object) ?? 0) : 0
      if (i > 0 && h > 0) y += gap
      const keep = h === 0 || (y + h >= lo && y <= hi)
      const result = keep ? cut(kid, y) : spacer(h)
      y += h
      return result
    })
    return { ...node, children: out }
  }
  return cut(node, 0)
}

