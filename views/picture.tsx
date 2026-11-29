// Draws one picture into a box of cells: real pixels where the terminal
// draws them (an Image given the picture's bytes), else quadrant cells
// (a Raster, four pixels per cell). Shared by the reading flow and the
// full-pane viewer.

import type { ImagePixels } from '../types'
import { quadrantCells, type Thumb } from '../lib/thumb'
import { C, type Els } from './list'
import { registerFallback } from '../lib/image-budget'

export type PictureArgs = {
  els: Els
  surface?: string
  mode: 'blocks' | 'pixels'
  /** The picture's pixels for cells, and its aspect. */
  thumb: Thumb
  /** What a pixel terminal draws, its bytes included. */
  pixels?: ImagePixels
  columns: number
  maxRows: number
  key: string
  alt: string
  /** What the picture is (its source): the cells drawn for it are kept and reused. */
  cacheKey?: string
}

/**
 * Cells already worked out, by picture and box: a redraw (each scroll tick,
 * every second while research runs) reuses them instead of splitting every
 * cell's four pixels again. The thumbnail's size and text length are in the
 * key, so a new decode of the same source is never mistaken for the old one.
 */
/** An Image's source: the PNG, or RGBA pixels; undefined without bytes. */
export type ImageBytes = { png: string } | { rgba: string; width: number; height: number }
export function imageSourceOf(px: ImagePixels | undefined): ImageBytes | undefined {
  if (!px?.base64) return undefined
  return px.format === 'png' ? { png: px.base64 } : { rgba: px.base64, width: px.width, height: px.height }
}

const cellCache = new Map<string, { columns: number; rows: number; cells: string }>()
const CELL_CACHE = 48

function cellsFor(a: PictureArgs, cols: number): { columns: number; rows: number; cells: string } {
  const key = a.cacheKey ? `${a.cacheKey}|${a.thumb.width}x${a.thumb.height}|${a.thumb.rgb.length}|${cols}|${a.maxRows}` : undefined
  const hit = key ? cellCache.get(key) : undefined
  if (hit) {
    cellCache.delete(key!)
    cellCache.set(key!, hit)
    return hit
  }
  const cells = quadrantCells(a.thumb, cols, a.maxRows)
  if (key) {
    cellCache.set(key, cells)
    while (cellCache.size > CELL_CACHE) {
      const oldest = cellCache.keys().next().value
      if (oldest === undefined) break
      cellCache.delete(oldest)
    }
  }
  return cells
}

/** The picture, or a line saying why it cannot be drawn here. */
export function drawPicture(a: PictureArgs) {
  const { Text } = a.els
  const els = a.els as { Raster?: unknown; Image?: unknown }
  if (a.surface !== 'terminal' || !els.Raster) {
    return <Text color={C.tree}>{'▣ image (drawn in the terminal only)'}</Text>
  }
  const cols = Math.max(4, a.columns)
  const Raster = els.Raster as (props: { key: string; columns: number; rows: number; cells: string }) => never
  const source = a.mode === 'pixels' ? imageSourceOf(a.pixels) : undefined
  if (source && els.Image) {
    const Img = els.Image as (props: {
      key: string
      source: ImageBytes
      columns: number
      rows: number
      alt: string
    }) => never
    // A cell is about twice as tall as it is wide.
    const rows = Math.max(1, Math.min(a.maxRows, Math.round((cols * a.thumb.height) / a.thumb.width / 2)))
    // Cells in its place, should this drawing run out of room for Image bytes: the same box, so nothing moves.
    const fit = cellsFor({ ...a, maxRows: rows }, cols)
    const { Box } = a.els
    registerFallback(
      a.key,
      <Box key={a.key} width={cols} height={rows} flexShrink={0} justifyContent="center">
        <Raster key={`${a.key}:cells`} columns={fit.columns} rows={fit.rows} cells={fit.cells} />
      </Box>,
    )
    return <Img key={a.key} source={source} columns={cols} rows={rows} alt={a.alt || ' '} />
  }
  const cells = cellsFor(a, cols)
  return <Raster key={a.key} columns={cells.columns} rows={cells.rows} cells={cells.cells} />
}
