// Picture thumbnails: decoded pixels -> a small RGB grid kept in state ->
// Raster cells, two pixels per cell with the upper half block (▀): the
// foreground paints the top pixel, the background the bottom one.

import type { Pixels } from './png'

/** A downscaled picture: `rgb` is width*height*3 bytes, base64. */
export type Thumb = { width: number; height: number; rgb: string }

const toB64 = (bytes: Uint8Array): string => {
  const withApi = bytes as Uint8Array & { toBase64?: () => string }
  if (typeof withApi.toBase64 === 'function') return withApi.toBase64()
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export const fromB64 = (text: string): Uint8Array => {
  const api = Uint8Array as unknown as { fromBase64?: (t: string) => Uint8Array }
  if (typeof api.fromBase64 === 'function') return api.fromBase64(text)
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** Box-filter downscale to `width` pixels wide, keeping the aspect; alpha over white. */
export function downscale(src: Pixels, width: number): Thumb {
  const w = Math.max(1, Math.min(width, src.width))
  const h = Math.max(1, Math.round((src.height * w) / src.width))
  const out = new Uint8Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * src.height) / h)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / h))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.width) / w)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / w))
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4
          const a = src.rgba[i + 3]! / 255
          r += src.rgba[i]! * a + 255 * (1 - a)
          g += src.rgba[i + 1]! * a + 255 * (1 - a)
          b += src.rgba[i + 2]! * a + 255 * (1 - a)
          n++
        }
      }
      const o = (y * w + x) * 3
      out[o] = Math.round(r / n)
      out[o + 1] = Math.round(g / n)
      out[o + 2] = Math.round(b / n)
    }
  }
  return { width: w, height: h, rgb: toB64(out) }
}

/** Raster cells for a thumb drawn `columns` wide: the size and the packed cells. */
export function rasterCells(thumb: Thumb, columns: number, maxRows: number): { columns: number; rows: number; cells: string } {
  const rgb = fromB64(thumb.rgb)
  const cols = Math.max(1, Math.min(columns, 512))
  const pxRows = Math.max(2, Math.round((thumb.height * cols) / thumb.width))
  const rows = Math.max(1, Math.min(maxRows, Math.ceil(pxRows / 2), 256))
  const words = new Uint32Array(cols * rows * 3)
  const pixel = (px: number, py: number): number => {
    const sx = Math.min(thumb.width - 1, Math.floor((px * thumb.width) / cols))
    const sy = Math.min(thumb.height - 1, Math.floor((py * thumb.height) / pxRows))
    const i = (sy * thumb.width + sx) * 3
    return ((rgb[i] ?? 255) << 16) | ((rgb[i + 1] ?? 255) << 8) | (rgb[i + 2] ?? 255)
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const k = (y * cols + x) * 3
      words[k] = 0x2580 // ▀
      words[k + 1] = pixel(x, y * 2)
      words[k + 2] = y * 2 + 1 < pxRows ? pixel(x, y * 2 + 1) : 0x01000000
    }
  }
  return { columns: cols, rows, cells: toB64(new Uint8Array(words.buffer)) }
}

// Quadrant glyphs by which of the 2×2 pixels take the foreground:
// bit 1 upper-left, 2 upper-right, 4 lower-left, 8 lower-right.
const QUADRANTS = [
  0x20, 0x2598, 0x259d, 0x2580, 0x2596, 0x258c, 0x259e, 0x259b, 0x2597, 0x259a, 0x2590, 0x259c, 0x2584, 0x2599, 0x259f, 0x2588,
]

/**
 * Raster cells at four pixels per cell (2×2): each cell is split between the
 * two colors that fit its four pixels best, drawn with a quadrant glyph.
 * Twice the detail across of `rasterCells`, at the same height.
 */
export function quadrantCells(thumb: Thumb, columns: number, maxRows: number): { columns: number; rows: number; cells: string } {
  const rgb = fromB64(thumb.rgb)
  const cols = Math.max(1, Math.min(columns, 512))
  const pxW = cols * 2
  // A cell is about twice as tall as wide, so a quadrant pixel is twice as tall as wide too:
  // the rows are those of half blocks, the detail across doubles.
  const pxRows = Math.max(2, Math.round((thumb.height * cols) / thumb.width / 2) * 2)
  const rows = Math.max(1, Math.min(maxRows, pxRows / 2, 256))
  // Box-sample the picture to pxW × (rows*2).
  const pxH = rows * 2
  const px = new Float64Array(pxW * pxH * 3)
  for (let y = 0; y < pxH; y++) {
    const y0 = Math.floor((y * thumb.height) / pxRows)
    const y1 = Math.max(y0 + 1, Math.min(thumb.height, Math.floor(((y + 1) * thumb.height) / pxRows)))
    for (let x = 0; x < pxW; x++) {
      const x0 = Math.floor((x * thumb.width) / pxW)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * thumb.width) / pxW))
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (Math.min(yy, thumb.height - 1) * thumb.width + Math.min(xx, thumb.width - 1)) * 3
          r += rgb[i] ?? 0
          g += rgb[i + 1] ?? 0
          b += rgb[i + 2] ?? 0
          n++
        }
      }
      const o = (y * pxW + x) * 3
      px[o] = r / n
      px[o + 1] = g / n
      px[o + 2] = b / n
    }
  }
  const words = new Uint32Array(cols * rows * 3)
  const q = [0, 0, 0, 0].map(() => [0, 0, 0])
  const pack = (c: number[]): number => (Math.round(c[0]!) << 16) | (Math.round(c[1]!) << 8) | Math.round(c[2]!)
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      for (let i = 0; i < 4; i++) {
        const o = ((cy * 2 + (i >> 1)) * pxW + cx * 2 + (i & 1)) * 3
        q[i]![0] = px[o]!
        q[i]![1] = px[o + 1]!
        q[i]![2] = px[o + 2]!
      }
      // Every split of the four pixels into two groups (pixel 3 always in the
      // background group); keep the one with the least squared error.
      let best = { err: Infinity, mask: 0, fg: [0, 0, 0], bg: [0, 0, 0] }
      for (let mask = 0; mask < 8; mask++) {
        const fg = [0, 0, 0]
        const bg = [0, 0, 0]
        let nf = 0
        let nb = 0
        for (let i = 0; i < 4; i++) {
          const into = i < 3 && (mask >> i) & 1 ? fg : bg
          for (let c = 0; c < 3; c++) into[c]! += q[i]![c]!
          if (into === fg) nf++
          else nb++
        }
        for (let c = 0; c < 3; c++) {
          if (nf) fg[c]! /= nf
          bg[c]! /= nb
        }
        let err = 0
        for (let i = 0; i < 4; i++) {
          const m = i < 3 && (mask >> i) & 1 ? fg : bg
          for (let c = 0; c < 3; c++) err += (q[i]![c]! - m[c]!) ** 2
        }
        if (err < best.err) best = { err, mask, fg, bg }
      }
      // Glyph bits: mask bit 0 → upper-left (1), bit 1 → upper-right (2), bit 2 → lower-left (4).
      const glyph = (best.mask & 1 ? 1 : 0) | (best.mask & 2 ? 2 : 0) | (best.mask & 4 ? 4 : 0)
      const k = (cy * cols + cx) * 3
      words[k] = QUADRANTS[glyph]!
      words[k + 1] = glyph ? pack(best.fg) : pack(best.bg)
      words[k + 2] = pack(best.bg)
    }
  }
  return { columns: cols, rows, cells: toB64(new Uint8Array(words.buffer)) }
}
