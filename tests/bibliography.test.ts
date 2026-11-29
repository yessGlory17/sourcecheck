import { describe, expect, test } from 'claude-code/testing'

import { bibliography, bibliographyFile, sourcesOf } from '../lib/bibliography'
import { finishItem, newTrace, startItem } from '../lib/trace'
import type { Trace } from '../types'

const DAY = Date.UTC(2026, 10, 28, 10, 0)

function trace(): Trace {
  let t = newTrace('t', 's', DAY)
  const s = startItem(t, { tool: 'WebSearch', query: 'rust async', now: DAY })
  t = finishItem(s.trace, s.id, { now: DAY, status: 'ok', results: [{ title: 'Why async Rust {draft}', url: 'https://without.boats/blog/why/' }] })
  const a = startItem(t, { tool: 'WebFetch', url: 'https://without.boats/blog/why/', prompt: 'p', now: DAY })
  t = finishItem(a.trace, a.id, { now: DAY + 1000, status: 'ok', summary: 's' })
  const b = startItem(t, { tool: 'WebFetch', url: 'https://tokio.rs/', prompt: 'p', now: DAY })
  t = finishItem(b.trace, b.id, { now: DAY + 2000, status: 'ok', summary: 's' })
  const again = startItem(t, { tool: 'WebFetch', url: 'https://www.tokio.rs', prompt: 'p', now: DAY })
  t = finishItem(again.trace, again.id, { now: DAY + 3000, status: 'ok', summary: 's' })
  const failed = startItem(t, { tool: 'WebFetch', url: 'https://reddit.com/r/rust', prompt: 'p', now: DAY })
  t = finishItem(failed.trace, failed.id, { now: DAY, status: 'error', error: 'blocked' })
  return t
}

describe('bibliography', () => {
  test('sources: read pages once each, in the order read; failed reads and searches left out', async () => {
    expect(sourcesOf(trace()).map(s => s.url)).toEqual(['https://without.boats/blog/why/', 'https://tokio.rs/'])
  })

  test('Markdown: the pages read, then the searches; nothing guessed about the answer', async () => {
    const md = bibliography(trace(), 'md', DAY)
    expect(md).toContain('# Bibliography: rust async')
    expect(md).toContain('## Sources read\n\n1. **Why async Rust {draft}**. without.boats. <https://without.boats/blog/why/>')
    expect(md).toMatch(/2\. \*\*tokio\.rs\*\*\. tokio\.rs\. <https:\/\/tokio\.rs\/> \(accessed 2026-11-\d\d\)/)
    expect(md).not.toMatch(/[Cc]evapta/)
    expect(md).toContain('## Searches made\n\n- rust async')
    expect(md).not.toContain('reddit')
  })

  test('BibTeX: @online entries with urldate, braces escaped', async () => {
    const bib = bibliography(trace(), 'bib', DAY)
    expect(bib).toContain('@online{tokio2026_2,')
    expect(bib).not.toContain('note =')
    expect(bib).toContain('  title = {Why async Rust \\{draft\\}},')
    expect(bib).toContain('  urldate = {2026-11-28},')
    expect(bib.match(/@online/g)?.length).toBe(2)
  })

  test('plain text, and the file name', async () => {
    expect(bibliography(trace(), 'txt', DAY)).toMatch(/2\. tokio\.rs\. \(n\.d\.\)\. tokio\.rs\. Accessed 2026-11-\d\d\. https:\/\/tokio\.rs\//)
    expect(bibliographyFile({ title: 'GTA 6 kaç satır kod?' }, 'bib', DAY)).toMatch(/^bibliography-gta-6-kac-satir-kod-20261128-\d{4}\.bib$/)
    expect(bibliography(newTrace('e', 's', DAY), 'md', DAY)).toContain('No pages were read in this trail.')
  })

  test('an address cannot break out of its field: braces in BibTeX, angle brackets and spaces in Markdown are percent-encoded', async () => {
    const trace = { title: 't', items: [{ id: '1', kind: 'fetch', status: 'ok', url: 'https://e.com/?q=}, note = {injected <x>', startedAt: 0, endedAt: 0 }] } as never
    const bib = bibliography(trace, 'bib', 0)
    expect(bib).toContain('url = {https://e.com/?q=%7D, note = %7Binjected <x>},')
    expect(bib).not.toContain('note = {')
    const md = bibliography(trace, 'md', 0)
    expect(md).toContain('<https://e.com/?q=},%20note%20=%20{injected%20%3Cx%3E>')
  })
})
