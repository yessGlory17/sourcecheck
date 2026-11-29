// A heavy, realistic session measured: a long page (from its WebFetch record)
// with pictures, a long trace with large model texts. Prints timings (PERF lines) and holds budgets, so a
// change that makes the pane slow fails here.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { SCREENSHOT_PNG_B64 } from './fixtures/screenshot'
import { decodePng } from '../lib/png'
import { downscale, fromB64, quadrantCells } from '../lib/thumb'
import { measure } from '../lib/measure'
import { readableFromFetch } from '../lib/page-text'
import { fetchedText } from './fixtures/fetched'

declare const console: { log: (...parts: unknown[]) => void }

const COLS = 80
const ROWS = 50
const PANE = {
  plugin: 'sourcecheck',
  component: 'Pane',
  requestId: 'sourcecheck',
  props: { title: 'Sourcecheck', isFocused: true, bodyColumns: COLS, placement: 'dock', scroll: { offset: 1, bodyRows: ROWS }, view: {} },
} as const

/** A long article as WebFetch's Markdown: 600 paragraphs, a code block every 50, a picture every 50. */
function bigPage(): string {
  const parts: string[] = ['A very long article', '', '# A very long article', '']
  for (let i = 0; i < 600; i++) {
    if (i % 50 === 25) parts.push(`![Picture ${i}](/img/p${i}.jpg)`, '')
    if (i % 50 === 10) parts.push('```rust', `fn f${i}() {`, `    let x = ${i};`, '    println!("{}", x);', '}', '```', '')
    if (i % 40 === 0) parts.push(`## Section ${i / 40}`, '')
    parts.push(`Paragraph ${i}: Rust uses stackless coroutines that compile each async function into a state machine, and **Tokio** schedules them on [worker threads](/x${i}) with work stealing.`, '')
  }
  return parts.join('\n')
}

const SUMMARY = 'Rust uses stackless coroutines that compile each async function into a state machine. Tokio schedules them on worker threads.'

function engine(on: On, options: { page?: string } = {}) {
  const clock = mock.clock(on, { now: 1_700_000_000_000 })
  mock.store(on)
  mock.env(on, { HOME: '/home/test' })
  const page = options.page ?? bigPage()
  let refused = 0
  on('session.id', () => ({ value: 'perf' }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.scroll', () => ({}))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', () => ({ value: '' }))
  // The mod has no network and runs no program.
  on('process.run', () => (refused++, { deny: 'no programs' }))
  on('http.fetch', () => (refused++, { deny: 'no network' }))
  // 40 page reads, each handing the model 50,000 characters; an article's record holds the page itself.
  const big = `${SUMMARY} `.repeat(Math.ceil(50_000 / (SUMMARY.length + 1))).slice(0, 50_000)
  on('tool.call', (_, e) => {
    if (e.tool === 'WebSearch') return { result: { query: 'q', results: [{ tool_use_id: 's', content: [{ title: 'T', url: 'https://example.com/a' }] }], durationSeconds: 1 }, text: 'Links: []' }
    const url = String((e as { url?: string }).url)
    const text = url.includes('/article') || url.includes('/short') ? fetchedText(url, page) : big
    return { result: { bytes: 400_000, code: 200, codeText: 'OK', result: text, durationMs: 900, url }, text }
  })
  return { clock, refused: () => refused }
}

const time = async <T,>(f: () => Promise<T>): Promise<[T, number]> => {
  const t0 = performance.now()
  const r = await f()
  return [r, performance.now() - t0]
}

const wheelOf = ($: { ui: { scroll: (e: never) => Promise<unknown> } }) => (by: number) =>
  $.ui.scroll({ component: 'Pane', requestId: 'sourcecheck', offset: 1 + by, by, bodyRows: ROWS, contentRows: ROWS + 2, origin: { kind: 'person' }, pointer: { column: 10, row: 10 } } as never)

test('40 traced calls: what the hook adds to each', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't' })
  const calls: number[] = []
  for (let i = 0; i < 40; i++) {
    if (i % 4 === 0) await $.tool.call({ tool: 'WebSearch', query: `query ${i}`, mode: 'standard' } as never)
    const [, ms] = await time(() => $.tool.call({ tool: 'WebFetch', url: `https://site${i}.example/article`, prompt: 'p' }))
    calls.push(ms)
  }
  calls.sort((a, b) => a - b)
  const median = calls[20]!
  console.log(`PERF call median ${median.toFixed(1)}ms p90 ${calls[36]!.toFixed(1)}ms`)
  expect(median).toBeLessThan(25)
})

test('a long page with 12 pictures (as links): opening it from its record, then scrolling it', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: 'https://site.example/article', prompt: 'p' })
  const [ui, openMs] = await time(() => $.ui.mount({ ...PANE, surface: 'terminal' }))
  const [, loadMs] = await time(async () => {
    await world.clock.advance(5)
    await world.clock.advance(5)
  })
  const drawn = JSON.stringify(await ui.drawn())
  console.log(`PERF open ${openMs.toFixed(0)}ms · page from its record ${loadMs.toFixed(0)}ms · drawing ${(drawn.length / 1024).toFixed(0)} KB`)
  expect(world.refused()).toBe(0)
  const wheel = wheelOf($ as never)
  const ticks: number[] = []
  for (let i = 0; i < 20; i++) {
    const [, ms] = await time(async () => {
      await wheel(1)
      await ui.drawn()
    })
    ticks.push(ms)
  }
  ticks.sort((a, b) => a - b)
  console.log(`PERF scroll tick median ${ticks[10]!.toFixed(1)}ms p90 ${ticks[18]!.toFixed(1)}ms`)
  await ui.unmount()
  expect(ticks[10]!).toBeLessThan(60)
})

test('the same scroll on a short page: what the harness itself costs a tick', async ($, on) => {
  const world = engine(on, { page: 'Short\n\n# Short\n\n' + 'A short paragraph that is long enough to count as text in reader mode.\n\n'.repeat(30) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: 'https://site.example/short', prompt: 'p' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await world.clock.advance(5)
  const wheel = wheelOf($ as never)
  const ticks: number[] = []
  for (let i = 0; i < 20; i++) {
    const [, ms] = await time(async () => {
      await wheel(i % 2 ? -1 : 1)
      await ui.drawn()
    })
    ticks.push(ms)
  }
  ticks.sort((a, b) => a - b)
  console.log(`PERF short page tick median ${ticks[10]!.toFixed(1)}ms`)
  await ui.unmount()
})

test('the pieces alone: parsing, decoding, cells, measuring', async () => {
  const record = fetchedText('https://example.com/a', bigPage())
  const [read, parseMs] = await time(async () => readableFromFetch(record, 'https://example.com/a'))
  const page = read!
  const [decoded, pngMs] = await time(async () => decodePng(fromB64(SCREENSHOT_PNG_B64)))
  const thumb = downscale(decoded, 144)
  const [, cellsMs] = await time(async () => {
    for (let i = 0; i < 12; i++) quadrantCells(thumb, 76, 24)
  })
  console.log(`PERF parse 600-paragraph page ${parseMs.toFixed(1)}ms (${page.blocks.length} blocks)`)
  console.log(`PERF decode png 640px ${pngMs.toFixed(1)}ms`)
  console.log(`PERF quadrant cells ×12 pictures ${cellsMs.toFixed(1)}ms`)
  const [, measureMs] = await time(async () => measure({ type: 'Box', props: {}, children: page.blocks.map(b => ({ type: 'Text', props: { wrap: 'wrap' }, children: [b.text] })) }, 76))
  console.log(`PERF measure 600 blocks ${measureMs.toFixed(1)}ms`)
})
