// Pictures, only when the person turned them on (/sourcecheck-images): each
// one comes through wsrv.nl, a free, open-source image proxy. The pane never
// connects to a picture's own site; it asks wsrv.nl for the picture re-encoded
// as a small PNG, as base64 text (`$.http.fetch` carries text only), and
// checks that what comes back is a PNG of the size asked for before decoding.
//
// What the person is told before turning it on (PROXY_NOTICE): wsrv.nl sees
// their IP address and the address of every picture shown, and keeps logs for
// 7 days; the picture's site sees wsrv.nl, not them.

import type { EngineInterface } from 'claude-code'
import type { ImagePixels } from '../types'
import { decodePng } from './png'
import { downscale, fromB64, type Thumb } from './thumb'
import { refusedUrl } from './urls'
import type { ImageMode } from './terminal'

type $ = EngineInterface

export const PROXY_ORIGIN = 'https://wsrv.nl'
export const PROXY_NAME = 'wsrv.nl'

/** What the person reads before pictures are turned on, word for word. */
export const PROXY_NOTICE =
  'Show pictures through wsrv.nl?\n\n' +
  'Sourcecheck never downloads pictures from the pages themselves. With this on, every picture you see in the pane is fetched by wsrv.nl, a free, open-source image proxy run by volunteers (servers in the EU), and sent to the pane as a small PNG.\n\n' +
  '• wsrv.nl sees your IP address and the address of every picture shown, and keeps these logs for 7 days.\n' +
  "• The picture's own site sees wsrv.nl, not you.\n" +
  '• Pictures on your own network are never sent to it.\n\n' +
  'Turn it off any time with /sourcecheck-images off.'

/** Pictures fetched per page; the rest keep their caption. */
export const MAX_PICTURES_SHOWN = 12
/** Pixels across asked for: a pixel terminal draws up to about 90 cells of 8-10 px; cells need two per cell. */
const WIDTH: Record<ImageMode, number> = { pixels: 640, blocks: 288 }
/** The tallest picture asked for, at that width. */
const HEIGHT: Record<ImageMode, number> = { pixels: 1280, blocks: 576 }
/** The longest answer read: the base64 of a 2 MiB PNG. */
const MAX_ANSWER = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 64
const TIMEOUT_MS = 15_000
/** Pixels kept across for cell drawing: two per cell, the reading column at most 72 cells. */
const THUMB_WIDTH = 144

/** The wsrv.nl address for `src`: a PNG no larger than the box, never enlarged, as base64 text. */
export function proxyUrl(src: string, mode: ImageMode): string {
  const q = new URLSearchParams({ url: src, output: 'png', w: String(WIDTH[mode]), h: String(HEIGHT[mode]), fit: 'inside', we: '', encoding: 'base64' })
  return `${PROXY_ORIGIN}/?${q.toString()}`
}

export type PictureResult = { thumb: Thumb; pixels?: ImagePixels } | { error: string }

/** A PNG's size from its header, or undefined when the bytes are not a PNG. */
function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return undefined
  const u32 = (i: number) => ((bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!) >>> 0
  return { width: u32(16), height: u32(20) }
}

/** One picture through the proxy: its thumbnail for cells and, on a pixel terminal, the PNG itself. Never throws. */
export async function fetchPicture($: $, src: string, mode: ImageMode): Promise<PictureResult> {
  // An address on the person's own network is never handed to a third party.
  const refused = refusedUrl(src)
  if (refused) return { error: refused }
  let timer: { cancel: () => void } | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = $.clock.after(TIMEOUT_MS, () => reject(new Error('timed out')))
    })
    const answer = await Promise.race([$.http.fetch(proxyUrl(src, mode), { headers: { accept: 'text/plain' } }), timeout])
    if (!answer.ok) {
      let reason = `HTTP ${answer.status}`
      try {
        const body = JSON.parse(answer.text.slice(0, 2000)) as { message?: unknown }
        if (typeof body.message === 'string') reason = body.message.slice(0, 120)
      } catch {
        // not JSON: the status says enough
      }
      return { error: `${PROXY_NAME}: ${reason}` }
    }
    const text = answer.text.trim()
    const prefix = 'data:image/png;base64,'
    if (!text.startsWith(prefix)) return { error: `${PROXY_NAME} did not send a PNG` }
    if (text.length > MAX_ANSWER) return { error: 'too large' }
    const base64 = text.slice(prefix.length)
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return { error: `${PROXY_NAME} sent a broken picture` }
    const bytes = fromB64(base64)
    const size = pngSize(bytes)
    // The size asked for, checked before decoding: what comes back is trusted no further than that.
    if (!size || !size.width || !size.height || size.width > WIDTH[mode] || size.height > HEIGHT[mode]) {
      return { error: `${PROXY_NAME} sent a picture of the wrong size` }
    }
    const thumb = downscale(decodePng(bytes), Math.min(THUMB_WIDTH, size.width))
    return mode === 'pixels' ? { thumb, pixels: { format: 'png', width: size.width, height: size.height, base64 } } : { thumb }
  } catch (error) {
    return { error: error instanceof Error ? error.message.replace(/^png: /, '') : String(error) }
  } finally {
    timer?.cancel()
  }
}

/** Runs `work` over `items` with at most `limit` at a time. */
export async function pool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++]!
      await work(item).catch(() => undefined)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
}
