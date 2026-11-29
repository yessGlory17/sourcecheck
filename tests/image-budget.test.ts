import { describe, expect, test } from 'claude-code/testing'

import { fitImageBudget, imagesIn, registerFallback, sourceBytes, TREE_IMAGE_BYTES } from '../lib/image-budget'

const picture = (key: string, kb: number) => ({
  type: 'Image',
  key,
  props: { key, source: { rgba: 'A'.repeat(Math.ceil((kb * 1024 * 4) / 3)), width: 10, height: 10 }, columns: 40, rows: 10, alt: ' ' },
  children: [],
})
const page = (...kids: unknown[]) => ({ type: 'Box', props: { flexDirection: 'column' }, children: kids })
const bytesOf = (tree: unknown) => imagesIn(tree).reduce((sum, i) => sum + sourceBytes(i.props?.source), 0)

describe('Image bytes per drawing', () => {
  test('a drawing under the limit is left as it is', () => {
    const tree = page(picture('img:0', 400), picture('img:1', 400))
    expect(fitImageBudget(tree, new Set())).toBe(tree)
  })

  test('over the limit: pictures on screen keep their pixels, the rest draw as cells', () => {
    for (let i = 0; i < 6; i++) registerFallback(`img:${i}`, { type: 'Raster', key: `img:${i}:cells`, props: {}, children: [] })
    const tree = page(...Array.from({ length: 6 }, (_, i) => picture(`img:${i}`, 500)))
    const fitted = fitImageBudget(tree, new Set(['img:4', 'img:5']))
    expect(bytesOf(fitted)).toBeLessThanOrEqual(TREE_IMAGE_BYTES)
    const kept = imagesIn(fitted).map(i => i.key)
    // On screen first, then the margins in order, while they fit.
    expect(kept).toEqual(['img:0', 'img:1', 'img:4', 'img:5'].filter(k => kept.includes(k)))
    expect(kept).toContain('img:4')
    expect(kept).toContain('img:5')
    expect(JSON.stringify(fitted)).toContain('"img:2:cells"')
  })

  test('a picture with no cells registered leaves an empty box its size, so nothing below moves', () => {
    const tree = page(picture('big:a', 1500), picture('big:b', 1500))
    const fitted = fitImageBudget(tree, new Set(['big:b'])) as { children: { type: string; props: { height?: number } }[] }
    expect(fitted.children[0]).toEqual({ type: 'Box', props: { width: 40, height: 10, flexShrink: 0 }, children: [] })
    expect(fitted.children[1]?.type).toBe('Image')
  })
})
