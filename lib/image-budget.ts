// The Pane takes at most 2 MiB of Image bytes in one tree: past that the
// engine refuses the whole drawing and the pane goes blank. Each drawing is
// held to that: pictures on screen first, then those in the window's margins
// in order; one that does not fit draws as cells this time (its Raster,
// registered when the picture was built) and as pixels once it has room.

type Node = { type?: string; key?: string; props?: Record<string, unknown>; children?: unknown }

/** The engine's limit, less room for anything drawn beside the pictures. */
export const TREE_IMAGE_BYTES = 2 * 1024 * 1024 - 64 * 1024

/** The cells to draw in a picture's place when its bytes do not fit, by the Image's key. */
const fallbacks = new Map<string, unknown>()
const FALLBACKS = 64

export function registerFallback(key: string, node: unknown): void {
  fallbacks.delete(key)
  fallbacks.set(key, node)
  while (fallbacks.size > FALLBACKS) {
    const oldest = fallbacks.keys().next().value
    if (oldest === undefined) break
    fallbacks.delete(oldest)
  }
}

const childrenOf = (node: Node): unknown[] => {
  const c = node.children ?? node.props?.children
  return Array.isArray(c) ? c.flat(Infinity) : c === undefined || c === null || c === false ? [] : [c]
}

const keyOf = (node: Node): string | undefined => (node.key ?? (node.props?.key as string | undefined)) || undefined

/** Decoded bytes of an Image's source (base64 counts 3 bytes per 4 characters). */
export function sourceBytes(source: unknown): number {
  const s = source as { png?: string; rgba?: string } | undefined
  const b64 = s?.png ?? s?.rgba
  return typeof b64 === 'string' ? Math.floor((b64.length * 3) / 4) : 0
}

/** The Images of a tree, in drawing order. */
export function imagesIn(tree: unknown): Node[] {
  const out: Node[] = []
  const walk = (n: unknown): void => {
    if (n === null || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    const node = n as Node
    if (node.type === 'Image') out.push(node)
    childrenOf(node).forEach(walk)
  }
  walk(tree)
  return out
}

/**
 * `tree` with its Images held to `budget` bytes: those keyed in `first` (on
 * screen) are served first, the rest in order; an Image left over becomes its
 * registered cells, or an empty box of its size.
 */
export function fitImageBudget(tree: unknown, first: ReadonlySet<string>, budget = TREE_IMAGE_BYTES): unknown {
  const images = imagesIn(tree)
  if (images.reduce((sum, i) => sum + sourceBytes(i.props?.source), 0) <= budget) return tree
  const order = [...images.filter(i => first.has(keyOf(i) ?? '')), ...images.filter(i => !first.has(keyOf(i) ?? ''))]
  const kept = new Set<Node>()
  let spent = 0
  for (const image of order) {
    const bytes = sourceBytes(image.props?.source)
    if (spent + bytes <= budget) {
      spent += bytes
      kept.add(image)
    }
  }
  const swap = (n: unknown): unknown => {
    if (n === null || typeof n !== 'object') return n
    if (Array.isArray(n)) return n.map(swap)
    const node = n as Node
    if (node.type === 'Image') {
      if (kept.has(node)) return node
      const key = keyOf(node)
      const cells = key ? fallbacks.get(key) : undefined
      return cells ?? { type: 'Box', props: { width: node.props?.columns, height: node.props?.rows, flexShrink: 0 }, children: [] }
    }
    const kids = childrenOf(node)
    if (kids.length === 0) return node
    const { children: _c, ...rest } = node
    const props = rest.props && 'children' in rest.props ? (({ children: _p, ...p }) => p)(rest.props) : rest.props
    return { ...rest, props, children: kids.map(swap) }
  }
  return swap(tree)
}
