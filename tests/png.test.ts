import { describe, expect, test } from 'claude-code/testing'

import { decodePng } from '../lib/png'
import { downscale, fromB64, quadrantCells, rasterCells } from '../lib/thumb'
import { FILTERS_PNG_B64, GRAY_ALPHA_PNG_B64, PALETTE_PNG_B64, SCREENSHOT_PNG_B64 } from './fixtures/screenshot'

const px = (p: { width: number; rgba: Uint8Array }, x: number, y: number): number[] =>
  Array.from(p.rgba.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4))

describe('png', () => {
  test('every filter type decodes to the same pixels', async () => {
    const p = decodePng(fromB64(FILTERS_PNG_B64))
    expect([p.width, p.height]).toEqual([3, 5])
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 3; x++) {
        expect(px(p, x, y)).toEqual([10 * y + 40 * x, 200 - 30 * x, (17 * x * y) % 256, 255])
      }
    }
  })

  test('palette with transparency, stored block; gray + alpha', async () => {
    const pal = decodePng(fromB64(PALETTE_PNG_B64))
    expect(px(pal, 0, 0)).toEqual([255, 0, 0, 255])
    expect(px(pal, 1, 0)).toEqual([0, 0, 255, 0])
    const ga = decodePng(fromB64(GRAY_ALPHA_PNG_B64))
    expect(px(ga, 0, 0)).toEqual([128, 128, 128, 255])
    expect(px(ga, 1, 0)).toEqual([16, 16, 16, 0])
  })

  test('a real Chromium screenshot', async () => {
    const p = decodePng(fromB64(SCREENSHOT_PNG_B64))
    expect([p.width, p.height]).toEqual([640, 480])
    const [r, g, b] = px(p, 10, 10) // the black site header
    expect((r ?? 255) + (g ?? 255) + (b ?? 255)).toBeLessThan(60)
    const [r2, g2, b2] = px(p, 281, 184) // the magenta "Get Started" button
    expect(r2).toBeGreaterThan(150)
    expect(g2).toBeLessThan(100)
    expect(b2).toBeGreaterThan(100)
  })

  test('garbage is refused, not crashed on', async () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow()
  })

  test('a small file claiming a huge picture, or inflating past its size, is refused before memory is taken', async () => {
    const png = fromB64(SCREENSHOT_PNG_B64)
    // The same file, its header saying 60000 × 60000 (3.6 gigapixels).
    const huge = png.slice()
    const view = new DataView(huge.buffer)
    view.setUint32(16, 60_000)
    view.setUint32(20, 60_000)
    expect(() => decodePng(huge)).toThrow('png: too large')
    // A header saying 1 × 1 over data that inflates to far more: stopped at the size the header allows.
    const tiny = png.slice()
    new DataView(tiny.buffer).setUint32(16, 1)
    new DataView(tiny.buffer).setUint32(20, 1)
    expect(() => decodePng(tiny)).toThrow()
  })
})

describe('thumb', () => {
  test('downscale keeps the aspect; raster packs two pixels per cell', async () => {
    const thumb = downscale(decodePng(fromB64(SCREENSHOT_PNG_B64)), 120)
    expect([thumb.width, thumb.height]).toEqual([120, 90])
    const raster = rasterCells(thumb, 40, 100)
    expect([raster.columns, raster.rows]).toEqual([40, 15])
    const words = new Uint32Array(fromB64(raster.cells).buffer)
    expect(words.length).toBe(40 * 15 * 3)
    expect(words[0]).toBe(0x2580)
    expect((words[1] ?? 0xffffff) & 0xff).toBeLessThan(40) // top-left: the dark header
    // Capped rows.
    expect(rasterCells(thumb, 40, 6).rows).toBe(6)
  })
})

describe('quadrant cells', () => {
  const thumbOf = (w: number, h: number, px: number[][]) => {
    const rgb = new Uint8Array(px.flat())
    let bin = ''
    for (const b of rgb) bin += String.fromCharCode(b)
    return { width: w, height: h, rgb: btoa(bin) }
  }
  const R = [255, 0, 0]
  const B = [0, 0, 255]

  test('a 2×2 diagonal is one cell: ▞ with the two colors', async () => {
    const cells = quadrantCells(thumbOf(2, 2, [R, B, B, R]), 1, 10)
    expect([cells.columns, cells.rows]).toEqual([1, 1])
    const [glyph, fg, bg] = new Uint32Array(fromB64(cells.cells).buffer)
    expect(glyph).toBe(0x259e) // ▞: upper-right + lower-left
    expect(fg).toBe(0x0000ff)
    expect(bg).toBe(0xff0000)
  })

  test('flat cells are a space on the color; halves are ▌', async () => {
    const flat = new Uint32Array(fromB64(quadrantCells(thumbOf(2, 2, [R, R, R, R]), 1, 10).cells).buffer)
    expect([flat[0], flat[2]]).toEqual([0x20, 0xff0000])
    const half = new Uint32Array(fromB64(quadrantCells(thumbOf(2, 2, [B, R, B, R]), 1, 10).cells).buffer)
    expect(half[0]).toBe(0x258c) // ▌ left half
    expect([half[1], half[2]]).toEqual([0x0000ff, 0xff0000])
  })

  test('twice the detail across at the same rows as half blocks', async () => {
    const thumb = downscale(decodePng(fromB64(SCREENSHOT_PNG_B64)), 160)
    const q = quadrantCells(thumb, 40, 100)
    const h = rasterCells(thumb, 40, 100)
    expect([q.columns, q.rows]).toEqual([h.columns, h.rows])
  })
})
