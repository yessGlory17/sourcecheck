// A small PNG decoder: zlib inflate (RFC 1950/1951) and PNG unfiltering, to
// RGBA. The mod runs with no Node and no image APIs, and the page thumbnail is
// a page's PNG pictures. Non-interlaced, 8-bit; gray, gray+alpha,
// RGB, RGBA and palette. Throws on anything else.

export type Pixels = { width: number; height: number; rgba: Uint8Array }

// ---------------------------------------------------------------- inflate

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

type Huffman = { counts: Uint16Array; symbols: Uint16Array }

function huffman(lengths: ArrayLike<number>, n: number): Huffman {
  const counts = new Uint16Array(16)
  for (let i = 0; i < n; i++) counts[lengths[i] ?? 0]!++
  counts[0] = 0
  const offs = new Uint16Array(16)
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1]! + counts[i - 1]!
  const symbols = new Uint16Array(n)
  for (let i = 0; i < n; i++) {
    const len = lengths[i] ?? 0
    if (len) symbols[offs[len]!++] = i
  }
  return { counts, symbols }
}

let FIXED_LIT: Huffman | undefined
let FIXED_DIST: Huffman | undefined
function fixedTables(): [Huffman, Huffman] {
  if (!FIXED_LIT || !FIXED_DIST) {
    const l = new Uint8Array(288)
    l.fill(8, 0, 144)
    l.fill(9, 144, 256)
    l.fill(7, 256, 280)
    l.fill(8, 280, 288)
    FIXED_LIT = huffman(l, 288)
    FIXED_DIST = huffman(new Uint8Array(30).fill(5), 30)
  }
  return [FIXED_LIT, FIXED_DIST]
}

class Out {
  buf: Uint8Array
  len = 0
  /** The most bytes the stream may inflate to: past it, it is a bomb, not a picture. */
  max: number
  constructor(size: number, max = Infinity) {
    this.buf = new Uint8Array(Math.max(1024, Math.min(size, max)))
    this.max = max
  }
  ensure(extra: number): void {
    if (this.len + extra > this.max) throw new Error('png: inflates past its size')
    if (this.len + extra <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.len + extra) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.len))
    this.buf = next
  }
}

/** Inflates a zlib stream (2-byte header, deflate data, adler32 ignored). */
export function inflateZlib(data: Uint8Array, sizeHint = 0, maxOut = Infinity): Uint8Array {
  if (data.length < 2 || (data[0]! & 0x0f) !== 8) throw new Error('png: not a zlib deflate stream')
  let pos = 2
  let bitBuf = 0
  let bitCnt = 0
  const bits = (need: number): number => {
    while (bitCnt < need) {
      if (pos >= data.length) throw new Error('png: truncated deflate data')
      bitBuf |= data[pos++]! << bitCnt
      bitCnt += 8
    }
    const value = bitBuf & ((1 << need) - 1)
    bitBuf >>>= need
    bitCnt -= need
    return value
  }
  const decode = (h: Huffman): number => {
    let code = 0
    let first = 0
    let index = 0
    for (let len = 1; len < 16; len++) {
      code |= bits(1)
      const count = h.counts[len]!
      if (code - count < first) return h.symbols[index + (code - first)]!
      index += count
      first += count
      first <<= 1
      code <<= 1
    }
    throw new Error('png: bad huffman code')
  }
  const out = new Out(sizeHint || data.length * 4, maxOut)
  let last = 0
  while (!last) {
    last = bits(1)
    const type = bits(2)
    if (type === 0) {
      bitBuf = 0
      bitCnt = 0
      if (pos + 4 > data.length) throw new Error('png: truncated stored block')
      const len = data[pos]! | (data[pos + 1]! << 8)
      pos += 4
      out.ensure(len)
      out.buf.set(data.subarray(pos, pos + len), out.len)
      out.len += len
      pos += len
      continue
    }
    let lit: Huffman
    let dist: Huffman
    if (type === 1) [lit, dist] = fixedTables()
    else if (type === 2) {
      const hlit = bits(5) + 257
      const hdist = bits(5) + 1
      const hclen = bits(4) + 4
      const cl = new Uint8Array(19)
      for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]!] = bits(3)
      const clh = huffman(cl, 19)
      const lengths = new Uint8Array(hlit + hdist)
      for (let i = 0; i < hlit + hdist; ) {
        const sym = decode(clh)
        if (sym < 16) lengths[i++] = sym
        else {
          let rep = 0
          let val = 0
          if (sym === 16) {
            if (i === 0) throw new Error('png: bad length repeat')
            val = lengths[i - 1]!
            rep = 3 + bits(2)
          } else if (sym === 17) rep = 3 + bits(3)
          else rep = 11 + bits(7)
          while (rep-- && i < lengths.length) lengths[i++] = val
        }
      }
      lit = huffman(lengths.subarray(0, hlit), hlit)
      dist = huffman(lengths.subarray(hlit), hdist)
    } else throw new Error('png: bad deflate block type')
    for (;;) {
      const sym = decode(lit)
      if (sym < 256) {
        out.ensure(1)
        out.buf[out.len++] = sym
      } else if (sym === 256) break
      else {
        const li = sym - 257
        if (li >= 29) throw new Error('png: bad length symbol')
        const len = LEN_BASE[li]! + bits(LEN_EXTRA[li]!)
        const di = decode(dist)
        if (di >= 30) throw new Error('png: bad distance symbol')
        const d = DIST_BASE[di]! + bits(DIST_EXTRA[di]!)
        if (d > out.len) throw new Error('png: distance too far back')
        out.ensure(len)
        const b = out.buf
        for (let k = 0; k < len; k++, out.len++) b[out.len] = b[out.len - d]!
      }
    }
  }
  return out.buf.subarray(0, out.len)
}

// ---------------------------------------------------------------- PNG

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const u32 = (b: Uint8Array, i: number): number => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0

/** The largest picture decoded: 4096 px a side, 16 megapixels (64 MB of RGBA). */
const MAX_SIDE = 4096
const MAX_PIXELS = 16 * 1024 * 1024

export function decodePng(bytes: Uint8Array): Pixels {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error('png: bad signature')
  let pos = 8
  let width = 0
  let height = 0
  let depth = 0
  let colorType = 0
  let interlace = 0
  let palette: Uint8Array | undefined
  let trns: Uint8Array | undefined
  const idat: Uint8Array[] = []
  while (pos + 8 <= bytes.length) {
    const len = u32(bytes, pos)
    const type = String.fromCharCode(bytes[pos + 4]!, bytes[pos + 5]!, bytes[pos + 6]!, bytes[pos + 7]!)
    const body = bytes.subarray(pos + 8, pos + 8 + len)
    pos += 12 + len
    if (type === 'IHDR') {
      width = u32(body, 0)
      height = u32(body, 4)
      depth = body[8]!
      colorType = body[9]!
      interlace = body[12]!
    } else if (type === 'PLTE') palette = body
    else if (type === 'tRNS') trns = body
    else if (type === 'IDAT') idat.push(body)
    else if (type === 'IEND') break
  }
  if (!width || !height) throw new Error('png: no header')
  // Checked before anything is allocated: a small file may claim a huge picture.
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new Error('png: too large')
  if (depth !== 8) throw new Error(`png: bit depth ${depth} not supported`)
  if (interlace) throw new Error('png: interlaced not supported')
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType as 0 | 2 | 3 | 4 | 6]
  if (!channels) throw new Error(`png: color type ${colorType} not supported`)
  const total = idat.reduce((n, c) => n + c.length, 0)
  const joined = new Uint8Array(total)
  let at = 0
  for (const c of idat) {
    joined.set(c, at)
    at += c.length
  }
  const stride = width * channels
  const raw = inflateZlib(joined, (stride + 1) * height, (stride + 1) * height)
  if (raw.length < (stride + 1) * height) throw new Error('png: image data too short')

  // Unfilter in place into `cur`, row by row.
  const data = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    const src = y * (stride + 1) + 1
    const row = y * stride
    const prev = row - stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? data[row + x - channels]! : 0
      const b = y > 0 ? data[prev + x]! : 0
      const c = y > 0 && x >= channels ? data[prev + x - channels]! : 0
      let v = raw[src + x]!
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter !== 0) throw new Error(`png: bad filter ${filter}`)
      data[row + x] = v & 0xff
    }
  }

  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    const s = i * channels
    if (colorType === 6) rgba.set(data.subarray(s, s + 4), j)
    else if (colorType === 2) {
      rgba[j] = data[s]!
      rgba[j + 1] = data[s + 1]!
      rgba[j + 2] = data[s + 2]!
      rgba[j + 3] = 255
    } else if (colorType === 0 || colorType === 4) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = data[s]!
      rgba[j + 3] = colorType === 4 ? data[s + 1]! : 255
    } else {
      const k = data[s]!
      rgba[j] = palette?.[k * 3] ?? 0
      rgba[j + 1] = palette?.[k * 3 + 1] ?? 0
      rgba[j + 2] = palette?.[k * 3 + 2] ?? 0
      rgba[j + 3] = trns?.[k] ?? 255
    }
  }
  return { width, height, rgba }
}
