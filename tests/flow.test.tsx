import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { BLOG_MD, fetchedText } from './fixtures/fetched'
import { BLOG_HTML } from './fixtures/blog'
import { PROXY_PNG_64x48, PROXY_PNG_TOO_WIDE } from './fixtures/proxy-png'
import { cellWidth } from '../lib/measure'

const PANE = {
  plugin: 'sourcecheck',
  component: 'Pane',
  requestId: 'sourcecheck',
  props: {
    title: 'Sourcecheck',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const SEARCH_RESULT = {
  result: {
    query: 'rust async runtime',
    results: [
      {
        tool_use_id: 'srv_1',
        content: [
          { title: 'Why async Rust', url: 'https://without.boats/blog/why-async-rust/' },
          { title: 'Tokio', url: 'https://tokio.rs' },
        ],
      },
    ],
    durationSeconds: 0.8,
  },
  text: 'Web search results for query: "rust async runtime"',
}

const BLOG_URL = 'https://without.boats/blog/why-async-rust/'
/** What WebFetch hands the model for the blog post: Claude Code's line, then the page's own text. */
const BLOG_TEXT = fetchedText(BLOG_URL, BLOG_MD)
const FETCH_RESULT = {
  result: { bytes: 1234, code: 200, codeText: 'OK', result: BLOG_TEXT, durationMs: 900, url: BLOG_URL },
  text: BLOG_TEXT,
}
/** A WebFetch answer with the given text as what the model read. */
const fetchAnswer = (url: string, text: string) => ({ result: { ...FETCH_RESULT.result, url, result: text }, text })

/**
 * A WebSearch input. Builds differ on whether `mode` is a field (this session's
 * tool table has it, the validator's does not), so the input is typed loosely.
 */
const webSearch = (input: { query: string; agentId?: string }) =>
  ({ tool: 'WebSearch' as const, mode: 'standard' as const, ...input }) as { tool: 'WebSearch'; query: string; mode: 'standard' }

/** The engine beneath the mod: everything it calls, answered from memory. */
function engine(on: On, options: { isPlaced?: boolean; env?: Record<string, string>; pages?: (url: string) => string | undefined } = {}) {
  const clock = mock.clock(on, { now: 1_700_000_000_000 })
  mock.store(on)
  mock.env(on, { HOME: '/home/test', ...options.env })
  const files = new Map<string, string>()
  const opened: unknown[] = []
  const toasts: string[] = []
  const statuses: (string | undefined)[] = []
  on('session.id', () => ({ value: 'session-1' }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data/sourcecheck' } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: options.isPlaced === false ? { isPlaced: false, reason: 'unasked: 144 columns, 100 now' } : { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('ui.scroll', () => ({}))
  const copies: string[] = []
  on('ui.copy', (_, e) => (copies.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: text }
  })
  // The mod runs no program; its one network use is a page's HTML (`pages` answers it): every attempt is counted.
  const runs: (readonly string[])[] = []
  const fetched: string[] = []
  on('process.run', (_, e) => {
    runs.push(e.argv)
    throw new Error('the mod runs no program')
  })
  const requests: { url: string; headers: Record<string, string> }[] = []
  on('http.fetch', (_, e) => {
    fetched.push(e.url)
    requests.push({ url: e.url, headers: { ...(e.init?.headers ?? {}) } })
    const html = options.pages?.(e.url)
    if (html === undefined) throw new Error('no such page in the test')
    return { value: { status: 200, ok: true, headers: { 'content-type': 'text/html; charset=utf-8' }, text: html } }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'WebSearch') return SEARCH_RESULT
    if (e.tool === 'WebFetch' && String(e.url).includes('reddit')) return { isError: true as const, result: 'blocked', text: 'Unable to fetch' }
    if (e.tool === 'WebFetch' && String(e.url).includes('denied')) return { deny: 'policy says no' }
    if (e.tool === 'WebFetch') return FETCH_RESULT
    return { result: {} }
  })
  return { clock, files, opened, toasts, statuses, runs, copies, fetched, requests, fetches: () => fetched.length }
}

test('the tree: rows, nesting, why/learned lines, statuses, subagent branch; results untouched', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'research', turnId: 'turn-1' })

  const search = await $.tool.call(webSearch({ query: 'rust async runtime' }))
  expect(search.result).toEqual(SEARCH_RESULT.result)
  expect(search.text).toBe(SEARCH_RESULT.text)

  const fetched = await $.tool.call({ tool: 'WebFetch', url: 'https://without.boats/blog/why-async-rust/', prompt: 'Summarize the design' })
  expect(fetched.result).toEqual(FETCH_RESULT.result)

  const failed = await $.tool.call({ tool: 'WebFetch', url: 'https://reddit.com/r/rust', prompt: 'x' })
  expect(failed.isError).toBe(true)
  expect(failed.text).toBe('Unable to fetch')

  const sub = await $.tool.call(webSearch({ query: 'smol vs tokio', agentId: 'agent-7' }))
  expect(sub.result).toEqual(SEARCH_RESULT.result)

  // Untraced tools are not touched.
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  // The rows are written off the call's path: let that settle.
  await world.clock.advance(1)

  expect(world.opened.length).toBe(1)
  expect(world.statuses.at(-1)).toBe('🔍 2 · 📄 2 · ✗ 1')

  await $.turn.complete({
    answer: 'Per https://without.boats/blog/why-async-rust and Tokio docs.',
    durationMs: 5000,
    isAborted: false,
    turnId: 'turn-1',
    reason: 'answer',
  })

  // The turn's end brings the follow back to the tree.
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /✓ DONE/ })).toBeDefined()
    expect((await ui.find({ key: 'row:1' }))?.text).toContain('🔍 rust async runtime   2 results · 1 opened')
    const page = (await ui.find({ key: 'row:2' }))?.text ?? ''
    // The hit's title, or the page's own once the panel has read it.
    expect(page).toMatch(/├─ 📄 Why async Rust( — without\.boats)?  without\.boats  ✓/)
    expect(page).not.toContain('★')
    expect(await ui.find({ type: 'Text', text: '│     ? Summarize the design' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: `│     ✎ the page's own text · ${BLOG_MD.length.toLocaleString('en-US')} characters` })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '└─ · Tokio  tokio.rs' })).toBeDefined()
    // (The fake network answers every address with the blog page, so the panel may title the row by it.)
    expect((await ui.find({ key: 'row:3' }))?.text).toMatch(/📄 .+  reddit\.com  ✗ unreachable/)
    expect(await ui.find({ type: 'Text', text: '🤖 subagent #1' })).toBeDefined()
    expect((await ui.find({ key: 'row:4' }))?.text).toContain('   🔍 smol vs tokio')
    await ui.unmount()
  }

  expect([...world.files.keys()]).toEqual(['/data/sourcecheck/traces/0.json'])
  const saved = JSON.parse(world.files.get('/data/sourcecheck/traces/0.json') ?? '{}')
  expect(saved.trace.items.length).toBe(4)
  expect(saved.trace.title).toBe('rust async runtime')
  // What the model read from each call travels with the trace, word for word.
  expect(saved.modelSaw['1']).toEqual({ text: SEARCH_RESULT.text, length: SEARCH_RESULT.text.length, kind: 'search' })
  expect(saved.modelSaw['2']).toEqual({ text: FETCH_RESULT.text, length: FETCH_RESULT.text.length, kind: 'page' })
  expect(saved.modelSaw['3'].kind).toBe('error')
  expect(saved.trace.items[1].modelChars).toBe(FETCH_RESULT.text.length)
})

test('live follow: the page Claude is reading shows by itself, from the text WebFetch handed Claude; nothing is fetched', async ($, on) => {
  let release: () => void = () => undefined
  on('tool.call', { tool: 'WebFetch' }, async () => {
    await new Promise<void>(resolve => (release = resolve))
    return FETCH_RESULT
  })
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  await $.tool.call(webSearch({ query: 'rust async runtime' }))
  const running = $.tool.call({ tool: 'WebFetch', url: BLOG_URL, prompt: 'Summarize the design' })
  // Tall enough that the whole page is in the window (what lies far outside it is handed over as spacers).
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 400 } } })
  await world.clock.advance(5)

  // The pane went to the row by itself; while the call runs there is no text yet.
  expect(await ui.find({ type: 'Text', text: /⏳ Claude is reading…/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /The page shows here once WebFetch hands Claude its text/ })).toBeDefined()

  release()
  await running
  await world.clock.advance(5)
  // The title from the record's first line (Turndown's <title>).
  expect(await ui.find({ type: 'Text', text: '📄 Why async Rust — without.boats' })).toBeDefined()
  // The page as Markdown: real headings, a list, a fenced code block; the site's menu left out.
  const page = (await ui.findAll({ type: 'Markdown' })).map(m => m.text).join('\n')
  expect(page).toContain('stackless coroutines, which compile each async function')
  expect(page).toContain('# Why async Rust?')
  expect(page).toContain('## The runtime question')
  expect(page).toContain('- Tokio: multi-threaded')
  expect(page).toContain('```\n#[tokio::main]')
  // Links read as their text: none is left in the page.
  expect(page).toContain('crates such as Tokio and smol')
  expect(page).not.toContain('](')
  expect(page).not.toContain('Blog')
  // Pictures: a caption and where the picture is; none downloaded, the logo left out.
  expect(await ui.find({ type: 'Text', text: '▣ A future compiled to a state machine' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '▣ Runtime layers' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^▣ .*logo/ })).toBe(undefined)
  expect(JSON.stringify(await ui.drawn())).toContain('"href":"https://without.boats/img/state-machine.jpg","label":"↗ open"')
  expect(await ui.find({ type: 'Raster' })).toBe(undefined)
  expect(await ui.find({ type: 'Image' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /The page as Claude read it: the text WebFetch handed the model/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /📖 Reader mode   without\.boats · ~\d+ min read · \d+ words/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /✓ read/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /↳ from the search 🔍 "rust async runtime"/ })).toBeDefined()
  // Did Claude really read it: WebFetch's own record, what reached the model.
  expect(await ui.find({ type: 'Text', text: /WebFetch downloaded the page: HTTP 200 OK · 1 KB downloaded · 0\.9 s/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: `The model read ${BLOG_TEXT.length.toLocaleString('en-US')} characters: the page's own text (for a long page, its start, then a summary of the rest) (below, verbatim).` })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: "✎ What the model read" })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: "Source: Claude Code's tool record. No guessing, no text comparison." })).toBeDefined()
  // The address bar copies the address; it opens nothing in the browser.
  const bar = JSON.stringify(await ui.find({ key: 'chrome' }))
  expect(bar).not.toContain('"type":"Link"')
  await ui.press({ key: 'copy-address' })
  expect(world.copies.at(-1)).toBe(BLOG_URL)
  expect(world.toasts.at(-1)).toBe('Address copied.')
  // Not one request, not one program: the page came from Claude Code's record.
  expect(world.fetches()).toBe(0)
  expect(world.runs.length).toBe(0)

  // A new search takes the follow back to the tree.
  await $.tool.call(webSearch({ query: 'smol vs tokio' }))
  expect(await ui.find({ key: 'row:3' })).toBeDefined()
  await ui.unmount()
})

test('follow off: a new page does not move the pane', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(webSearch({ query: 'q' }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'follow' })
  expect(world.toasts.at(-1)).toBe('Live follow stopped.')
  await $.tool.call({ tool: 'WebFetch', url: 'https://tokio.rs', prompt: 'x' })
  await world.clock.advance(5)
  expect((await ui.find({ key: 'row:2' }))?.text).toContain('📄 Tokio  tokio.rs  ✓')
  expect((await ui.find({ key: 'follow' }))?.text).toBe(' ○ follow ')
  await ui.unmount()
})

test('a denied call is marked, passes on as denied, and the pane shows no page and fetches nothing', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const denied = await $.tool.call({ tool: 'WebFetch', url: 'https://denied.example', prompt: 'x' })
  expect(denied.isError ?? denied.deny).toBeDefined()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /✗ (denied|error)/ })).toBeDefined()
  await world.clock.advance(5)
  // Refused at its prompt: no page in the record, and the address never leaves the machine through the pane.
  expect(world.fetches()).toBe(0)
  expect(world.runs.length).toBe(0)
  expect(await ui.find({ type: 'Text', text: /This WebFetch call was refused: Claude read no page, so there is none to show/ })).toBeDefined()
  await ui.press({ key: 'back' })
  expect((await ui.find({ key: 'row:1' }))?.text).toContain('✗')
  await ui.unmount()
})

test('untrusted page text: links and pictures keep http(s) only; a long page shows where its own text stops', async ($, on) => {
  const url = 'https://evil.example/post'
  const words = 'Async Rust compiles each async function into a state machine that a runtime polls. '.repeat(4)
  const md = [
    'A hostile page',
    '',
    `${words}[local file](file:///etc/passwd), [script](javascript:alert(1)), [data](data:text/html,x), [ok](/next) and <a href="file:///etc/hosts">raw html</a>.`,
    '',
    '![a local picture](file:///home/me/secret.png)',
    '',
    '![a fine picture](https://cdn.example.com/photos/fine.jpg)',
    '',
    '[ref]: file:///etc/shadow',
    '',
    words,
  ].join('\n')
  const text = fetchedText(url, md, { total: 90_000, read: 40_000, unread: 20_000, summary: '**Summary**\n- The rest says that runtimes poll futures.' })
  on('tool.call', { tool: 'WebFetch' }, () => fetchAnswer(url, text))
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 400 } } })
  await $.tool.call({ tool: 'WebFetch', url, prompt: 'x' })
  await world.clock.advance(5)

  const page = (await ui.findAll({ type: 'Markdown' })).map(m => m.text).join('\n')
  expect(page).toContain('local file, script, data, ok and raw html.')
  expect(page).not.toContain('](')
  const drawn = JSON.stringify(await ui.drawn())
  // Nothing on the page draws as a link but http(s): no file:, javascript: or data: target anywhere.
  const hrefs = [...drawn.matchAll(/"href":"([^"]*)"/g)].map(m => m[1])
  expect(hrefs.length).toBeGreaterThan(0)
  expect(hrefs.every(h => /^https?:\/\//.test(h ?? ''))).toBe(true)
  expect(page).not.toMatch(/file:|javascript:|data:text/)
  expect(await ui.find({ type: 'Text', text: '▣ a fine picture' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^▣ a local picture/ })).toBe(undefined)
  // The page's own text, then Claude Code's split: the summary is said to be one, and drawn as a quote.
  expect(page).toContain("*The page's own text stops here. What follows is not the page: it is a model-written summary of the next 30,000 characters; the last 20,000 were not read at all.*")
  expect(page).toContain('> - The rest says that runtimes poll futures.')
  expect(world.fetches()).toBe(0)
  expect(world.runs.length).toBe(0)
  await ui.unmount()
})

test('a search-only research: a hit shows what the search gave Claude about it (title, address, the summary), then the page fetched by the pane', async ($, on) => {
  const text = [
    'Web search results for query: "rust async runtime"',
    '',
    'Links: [{"title":"Why async Rust","url":"https://without.boats/blog/why-async-rust/"},{"title":"Tokio","url":"https://tokio.rs"}]',
    '',
    'Based on the search results, Tokio is the most used async runtime for Rust.',
  ].join('\n')
  on('tool.call', { tool: 'WebSearch' }, () => ({ result: SEARCH_RESULT.result, text }))
  const world = engine(on, { pages: () => BLOG_HTML })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  await $.tool.call(webSearch({ query: 'rust async runtime' }))
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 200 } } })
  await ui.press({ key: 'hit:1:1' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: '🔍 What the search gave Claude about this page' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Only its title and address, in the list of results: "Tokio".' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Tokio is the most used async runtime for Rust/ })).toBeDefined()
  // Below it, the page as the pane fetched it, said to be that.
  expect(await ui.find({ type: 'Text', text: /^Not what Claude read: Claude did not open this page/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Markdown' })).map(m => m.text).join('\n')).toContain('stackless coroutines')
  // The old claim, that Claude saw the page's text inside the search, is gone: the record shows it did not.
  expect(await ui.find({ type: 'Text', text: /Claude saw this result's text inside the search/ })).toBe(undefined)
  expect(world.fetched).toEqual(['https://tokio.rs'])
  await ui.unmount()
})

/** Runs /sourcecheck-images with `args`, answering its question with `answer`; what was asked comes back. */
async function picturesCommand($: { command: { run: (e: never) => Promise<unknown> } }, args: string): Promise<{ text?: string }> {
  return (await $.command.run({ command: 'sourcecheck-images', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } } as never)) as { text?: string }
}

test('pictures through the proxy: off by default; turned on only after the person reads what it means; then only wsrv.nl is asked', async ($, on) => {
  const asked: string[] = []
  let answer = 'No, keep them off'
  // $.ui.ask is the engine's AskUserQuestion dialog: answered here with `answer`.
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asked.push(JSON.stringify(e))
    const question = (e as { questions: { question: string }[] }).questions[0]?.question ?? ''
    return { result: { questions: (e as { questions: unknown[] }).questions, answers: { [question]: answer } } }
  })
  const html = `<html><head><title>Pics</title></head><body><article><h1>Pics</h1><p>${'Words that make this an article long enough to read. '.repeat(6)}</p>
    <img src="https://cdn.example.com/photos/one.jpg" alt="One" width="640" height="400">
    <img src="https://cdn.example.com/photos/wide.png" alt="Wide" width="640" height="400">
    <img src="https://cdn.example.com/photos/broken.webp" alt="Broken" width="640" height="400">
    <img src="http://192.168.1.10/photos/cam.jpg" alt="Camera" width="640" height="400">
    <p>${'More words so the page stays an article for the reader. '.repeat(6)}</p></article></body></html>`
  const world = engine(on, {
    pages: url => {
      if (!url.startsWith('https://wsrv.nl/')) return html
      const src = new URL(url).searchParams.get('url') ?? ''
      return src.includes('one.jpg') ? PROXY_PNG_64x48 : src.includes('wide.png') ? PROXY_PNG_TOO_WIDE : '<html>not a picture</html>'
    },
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  await $.tool.call(webSearch({ query: 'pics' }))
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 400 } } })
  await ui.press({ key: 'hit:1:0' })
  await world.clock.advance(5)

  // Off: captions and links, the setting named, nothing sent to the proxy.
  expect(await ui.find({ type: 'Text', text: '▣ One' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Pictures are off: \/sourcecheck-images can show them through wsrv\.nl, a third-party proxy \(you are asked first\)/ })).toBeDefined()
  expect(world.fetched.some(u => u.startsWith('https://wsrv.nl/'))).toBe(false)

  // Turning on asks first, in plain words; "No" keeps them off.
  expect((await picturesCommand($ as never, 'on')).text).toBe('Pictures stay off.')
  expect(asked[0]).toContain('wsrv.nl sees your IP address and the address of every picture shown, and keeps these logs for 7 days.')
  expect(world.fetched.some(u => u.startsWith('https://wsrv.nl/'))).toBe(false)

  // "Yes": the pictures come through wsrv.nl alone, as PNGs no larger than the box asked for.
  answer = 'Yes, show pictures through wsrv.nl'
  expect((await picturesCommand($ as never, 'on')).text).toBe('Pictures are on: they come through wsrv.nl. /sourcecheck-images off turns them off.')
  await world.clock.advance(5)
  await world.clock.advance(5)
  const proxied = world.fetched.filter(u => u.startsWith('https://wsrv.nl/'))
  expect(proxied.length).toBe(3)
  for (const u of proxied) {
    const q = new URL(u).searchParams
    expect([q.get('output'), q.get('encoding'), q.get('fit'), q.get('w'), q.get('h')]).toEqual(['png', 'base64', 'inside', '288', '576'])
  }
  // Nothing went to a picture's own site, and the camera on the local network never reached the proxy.
  expect(world.fetched.some(u => u.includes('cdn.example.com') && !u.startsWith('https://wsrv.nl/'))).toBe(false)
  expect(proxied.some(u => u.includes('192.168'))).toBe(false)
  expect((await ui.findAll({ type: 'Raster' })).filter(r => r.key?.startsWith('img:')).length).toBe(1)
  expect(await ui.find({ type: 'Text', text: '▣ Wide · not shown (wsrv.nl sent a picture of the wrong size)' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '▣ Broken · not shown (wsrv.nl did not send a PNG)' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '▣ Camera · not shown (IP addresses are not opened)' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Pictures come through wsrv\.nl, a third-party proxy: it sees your IP address/ })).toBeDefined()
  expect(await world.files.size).toBeGreaterThanOrEqual(0)

  // Off again: captions only, and no more requests to the proxy.
  expect((await picturesCommand($ as never, 'off')).text).toContain('Pictures are off')
  await world.clock.advance(5)
  const before = world.fetched.filter(u => u.startsWith('https://wsrv.nl/')).length
  await ui.press({ key: 'refresh' })
  await world.clock.advance(5)
  expect(world.fetched.filter(u => u.startsWith('https://wsrv.nl/')).length).toBe(before)
  expect((await ui.findAll({ type: 'Raster' })).filter(r => r.key?.startsWith('img:')).length).toBe(0)
  expect(world.runs.length).toBe(0)
  await ui.unmount()
})

test('pictures on a pixel terminal (Ghostty): the PNG from the proxy goes to the terminal as an Image', async ($, on) => {
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = (e as { questions: { question: string }[] }).questions[0]?.question ?? ''
    return { result: { questions: (e as { questions: unknown[] }).questions, answers: { [question]: 'Yes, show pictures through wsrv.nl' } } }
  })
  const world = engine(on, { env: { TERM_PROGRAM: 'ghostty' }, pages: url => (url.startsWith('https://wsrv.nl/') ? PROXY_PNG_64x48 : undefined) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await picturesCommand($ as never, 'on')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 400 } } })
  await $.tool.call({ tool: 'WebFetch', url: BLOG_URL, prompt: 'x' })
  await world.clock.advance(5)
  await world.clock.advance(5)
  const proxied = world.fetched.filter(u => u.startsWith('https://wsrv.nl/'))
  expect(proxied.length).toBe(2)
  expect(new URL(proxied[0]!).searchParams.get('w')).toBe('640')
  const images = (await ui.findAll({ type: 'Image' })).filter(i => i.key?.startsWith('img:'))
  expect(images.length).toBe(2)
  expect(JSON.stringify(await ui.drawn())).toMatch(/"png":"iVBORw0KGgo/)
  await ui.unmount()
})

test('the mod fails open: a broken state store still lets the result through', async ($, on) => {
  on('state.set', () => {
    throw new Error('state is down')
  })
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const fetched = await $.tool.call({ tool: 'WebFetch', url: 'https://without.boats/blog/why-async-rust/', prompt: 'x' })
  expect(fetched.result).toEqual(FETCH_RESULT.result)
})

test('a narrow terminal gets one toast instead of a pane', async ($, on) => {
  const world = engine(on, { isPlaced: false })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(webSearch({ query: 'a' }))
  await $.tool.call(webSearch({ query: 'b' }))
  await world.clock.advance(1)
  expect(world.toasts).toEqual(['Sourcecheck: open it with /sourcecheck'])
})

test('the search detail links each opened hit to its page row', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(webSearch({ query: 'rust async runtime' }))
  await $.tool.call({ tool: 'WebFetch', url: 'https://without.boats/blog/why-async-rust/', prompt: 'Summarize the design' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await world.clock.advance(5)
  await ui.press({ key: 'back' })
  await ui.press({ key: 'row:1' })
  expect((await ui.find({ key: 'ref:1:0' }))?.text).toBe('→ #2 opened')
  expect(await ui.find({ type: 'Text', text: /seen in the search/ })).toBe(undefined)
  await ui.press({ key: 'ref:1:0' })
  expect(await ui.find({ type: 'Text', text: /📄 Why async Rust/ })).toBeDefined()
  await ui.unmount()
})

const SNIPPET_SEARCH = {
  result: {
    query: 'gta 6 lines of code',
    results: [
      {
        tool_use_id: 'srv_9',
        content: [
          {
            title: 'GTA 6 hacker has access to source code, shares 10K lines of code',
            url: 'https://www.dsogaming.com/news/gta-6-hacker/',
            snippet: 'Rust uses stackless coroutines that compile each async function into a state machine.',
          },
          { title: 'Tokio', url: 'https://tokio.rs/' },
          { title: 'Tokio again', url: 'https://www.tokio.rs' },
          { title: 'AMP copy', url: 'https://www.dsogaming.com/news/gta-6-hacker/amp/' },
        ],
      },
    ],
    durationSeconds: 1,
  },
  text: 'Web search results',
}

test('search hits open in the pane: what a WebFetch of the trail read of them, or that Claude did not; links in pages too, b goes back', async ($, on) => {
  const DSO = 'https://www.dsogaming.com/news/gta-6-hacker/'
  on('tool.call', { tool: 'WebSearch' }, () => SNIPPET_SEARCH)
  on('tool.call', { tool: 'WebFetch' }, () => fetchAnswer(DSO, fetchedText(DSO, BLOG_MD)))
  const world = engine(on, { pages: () => BLOG_HTML })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  await $.tool.call(webSearch({ query: 'gta 6 lines of code' }))
  await $.tool.call({ tool: 'WebFetch', url: DSO, prompt: 'x' })
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // Live follow went to the page WebFetch read; the tree's tab goes back to the tree.
  await ui.press({ key: 'tab:list' })
  // Duplicates (www, amp) fold: two hits, one of them opened by WebFetch.
  expect((await ui.find({ key: 'row:1' }))?.text).toMatch(/2 results · 1 opened$/)
  // An opened hit shows in the tree as its page row; the search detail lists every hit.
  await ui.press({ key: 'row:1' })
  await ui.press({ key: 'hit:1:0' })
  await world.clock.advance(5)

  // The hit WebFetch read: its text from that call's record.
  expect(await ui.find({ type: 'Text', text: '🌐 Why async Rust — without.boats' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /in the results of the search 🔍 "gta 6 lines of code"/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '→ #2 WebFetch opened this page' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '👁 Text in the search result' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '▣ A future compiled to a state machine' })).toBeDefined()

  expect(world.fetches()).toBe(0)

  // A hit Claude did not open: the pane fetches its HTML once, and says it is not what Claude read.
  await ui.press({ key: 'back' })
  await ui.press({ key: 'hit:1:1' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: /in the results of the search 🔍 "gta 6 lines of code" · not opened by WebFetch/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Not what Claude read: Claude did not open this page/ })).toBeDefined()
  expect(world.fetched).toEqual(['https://tokio.rs/'])

  // The browser chrome: a tab per page visited, the address of the page shown.
  // The tree's tab is pinned; at 60 columns the strip shows the active tab and offers ‹ for the other.
  expect(await ui.find({ key: 'tab:list' })).toBeDefined()
  // The tab: a framed box as tall as the address bar, ✕ inside.
  // The whole tab is one Button: its frame drawn in text, three rows, the title on the middle one.
  const tokioTab = ((await ui.find({ key: 'tab:url:https://tokio.rs/' }))?.text ?? '').split('\n')
  expect(tokioTab.length).toBe(3)
  expect(tokioTab[0]).toMatch(/^╭─+$/)
  expect(tokioTab[1]?.trimEnd()).toMatch(/^│ .{3} Tokio$/)
  expect(tokioTab[2]).toMatch(/^╰─+$/)
  // No favicon is fetched: the tab shows 🌐.
  expect(tokioTab[1]).toContain('🌐')
  const tabBox = JSON.stringify(await ui.drawn()).match(/"key":"box:tab:url:https:\/\/tokio\.rs\/"[^}]*/)?.[0] ?? ''
  expect(tabBox).toContain('"width":24')
  expect(tabBox).toContain('"height":3')
  expect(await ui.find({ key: 'tab:url:https://www.dsogaming.com/news/gta-6-hacker/' })).toBe(undefined)
  await ui.press({ key: 'tabs-left' })
  expect(await ui.find({ key: 'tab:url:https://www.dsogaming.com/news/gta-6-hacker/' })).toBeDefined()
  expect(await ui.find({ key: 'tabs-right' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /🔒 tokio\.rs/ })).toBeDefined()

  // ⟳ fetches the page again, past the cache.
  await ui.press({ key: 'refresh' })
  await world.clock.advance(5)
  expect(world.fetched).toEqual(['https://tokio.rs/', 'https://tokio.rs/'])
  expect(world.runs.length).toBe(0)

  // b: back to the search the hit came from; f: forward to the hit again.
  await ui.press({ key: 'back' })
  await world.clock.advance(5)
  expect(await ui.find({ key: 'hit:1:0' })).toBeDefined()
  await ui.press({ key: 'forward' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: /🔒 tokio\.rs/ })).toBeDefined()
  // ×: closes the tokio tab, shows the tab before it.
  await ui.press({ key: 'close:tab:url:https://tokio.rs/' })
  await world.clock.advance(5)
  expect(await ui.find({ key: 'tab:url:https://tokio.rs/' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /🔒 dsogaming\.com/ })).toBeDefined()
  // A tab press goes to its page; the tree's tab to the tree.
  await ui.press({ key: 'tab:list' })
  expect(await ui.find({ key: 'row:1' })).toBeDefined()

  // The search detail: each hit pressable, the snippet's first line under it.
  await ui.press({ key: 'row:1' })
  expect(await ui.find({ key: 'hit:1:1' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Rust uses stackless coroutines that compile/ })).toBeDefined()
  await ui.unmount()
})

test('pictures: a caption and ↗ where the picture is, on any terminal (pixels or cells) and off it; none downloaded', async ($, on) => {
  const world = engine(on, { env: { TERM_PROGRAM: 'ghostty' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: BLOG_URL, prompt: 'x' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 400 } } })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: '▣ A future compiled to a state machine' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '▣ Runtime layers' })).toBeDefined()
  expect(await ui.find({ type: 'Image' })).toBe(undefined)
  expect(await ui.find({ type: 'Raster' })).toBe(undefined)
  // No favicon either: the tab shows the site's letter.
  expect(await ui.find({ key: 'favicon:tab:item:1' })).toBe(undefined)
  expect(world.fetches()).toBe(0)
  expect(world.runs.length).toBe(0)
  await ui.unmount()
})

test('tabs: ⋯ closes others / right / left / all; the chrome stays at the top while scrolling', async ($, on) => {
  on('tool.call', { tool: 'WebSearch' }, () => SNIPPET_SEARCH)
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(webSearch({ query: 'gta 6 lines of code' }))
  await world.clock.advance(1)
  // Wide enough for every tab.
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 160 } })
  // Open both hits: two page tabs after the tree's.
  await ui.press({ key: 'hit:1:0' })
  await world.clock.advance(5)
  await ui.press({ key: 'tab:list' })
  await ui.press({ key: 'hit:1:1' })
  await world.clock.advance(5)
  const tabKeys = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => k.startsWith('tab:'))
  expect(await tabKeys()).toEqual(['tab:list', 'tab:url:https://www.dsogaming.com/news/gta-6-hacker/', 'tab:url:https://tokio.rs/'])
  // No visible hotkey labels anywhere in the chrome.
  expect(JSON.stringify(await ui.drawn())).not.toContain('"hotkey"')

  await ui.press({ key: 'tabs-menu' })
  expect(await ui.find({ key: 'tabs-close-left' })).toBeDefined()
  await ui.press({ key: 'tabs-close-left' }) // the active is tokio: dsogaming goes
  expect(await tabKeys()).toEqual(['tab:list', 'tab:url:https://tokio.rs/'])
  expect(await ui.find({ key: 'tabs-close-left' })).toBe(undefined) // the menu closed
  await ui.press({ key: 'tabs-menu' })
  await ui.press({ key: 'tabs-close-all' })
  expect(await tabKeys()).toEqual(['tab:list'])
  expect(await ui.find({ key: 'row:1' })).toBeDefined()
  await ui.unmount()

})

test('scrolling moves the content under a chrome that never moves; the engine window stays pinned', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: 'https://without.boats/blog/why-async-rust/', prompt: 'Summarize the design' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 20 } } })
  await world.clock.advance(5)
  const top = async () => JSON.stringify(await ui.drawn()).match(/"flexShrink":0,"marginTop":(-?\d+)/)?.[1]
  // A wheel tick down: three rows of content; the engine's window is put back on the pinned row.
  const wheel = (by: number) =>
    $.ui.scroll({ component: 'Pane', requestId: 'sourcecheck', offset: 1 + by, by, bodyRows: 20, contentRows: 22, origin: { kind: 'person' }, pointer: { column: 10, row: 10 } } as never)
  // Live follow may have brought the first highlight into view: start from the top.
  for (let i = 0; i < 100; i++) await wheel(-1)
  expect(await top()).toBe('0')
  await wheel(1)
  expect(await top()).toBe('-3')
  await wheel(1)
  expect(await top()).toBe('-6')
  await wheel(-1)
  expect(await top()).toBe('-3')
  // The chrome is the drawing's own first rows, not something moved over it.
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn.indexOf('"key":"chrome"')).toBeLessThan(drawn.indexOf('"key":"viewport"'))
  expect(drawn).not.toContain('"position":"absolute"')
  // Never above the top, never past the end.
  for (let i = 0; i < 5; i++) await wheel(-1)
  expect(await top()).toBe('0')
  for (let i = 0; i < 200; i++) await wheel(1)
  const end = Number(await top())
  expect(end).toBeLessThan(0)
  await wheel(1)
  expect(Number(await top())).toBe(end)
  await ui.unmount()
})

test('off the terminal a picture shows its caption and link too', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: BLOG_URL, prompt: 'x' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 400 } } })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: '▣ A future compiled to a state machine' })).toBeDefined()
  expect(JSON.stringify(await ui.drawn())).toContain('"href":"https://without.boats/img/diagram.png"')
  await ui.unmount()
})

test('a record with only a summary, or an HTTP error: the pane fetches the page itself, and says it is not what Claude read', async ($, on) => {
  on('tool.call', { tool: 'WebFetch' }, (_, e) =>
    String(e.url).includes('403')
      ? { result: { ...FETCH_RESULT.result, url: String(e.url), code: 403, codeText: 'Forbidden', result: 'The server returned HTTP 403 Forbidden.' }, text: 'The server returned HTTP 403 Forbidden.' }
      : fetchAnswer(String(e.url), 'Rust uses stackless coroutines that compile each async function into a state machine.'),
  )
  const world = engine(on, { pages: () => BLOG_HTML })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 1, bodyRows: 400 } } })
  await $.tool.call({ tool: 'WebFetch', url: 'https://www.example.com/post', prompt: 'x' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: /a model's summary of the page \(WebFetch handed over no page text\)/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Not what Claude read: Claude did not open this page, so the pane fetched its HTML just now/ })).toBeDefined()
  const page = (await ui.findAll({ type: 'Markdown' })).map(m => m.text).join('\n')
  expect(page).toContain('stackless coroutines, which compile each async function')
  expect(page).not.toContain('](')
  expect(await ui.find({ type: 'Text', text: '▣ A future compiled to a state machine' })).toBeDefined()
  // One GET for the HTML; none for its pictures or icon.
  expect(world.fetched).toEqual(['https://www.example.com/post'])
  // The request asks for little: the first 2 MB, uncompressed (the engine cannot cut a body short).
  expect(world.requests[0]?.headers).toMatchObject({ range: 'bytes=0-2097151', 'accept-encoding': 'identity' })
  await $.tool.call({ tool: 'WebFetch', url: 'https://example.com/403', prompt: 'x' })
  await world.clock.advance(5)
  expect(world.fetched).toEqual(['https://www.example.com/post', 'https://example.com/403'])
  expect(world.runs.length).toBe(0)
  await ui.unmount()
})

test("no fetch onto the person's network: a hit on a local address is refused before any request", async ($, on) => {
  const local = {
    result: { query: 'admin', results: [{ tool_use_id: 's', content: [{ title: 'Router', url: 'http://192.168.1.1/admin' }, { title: 'Box', url: 'http://printer.local/' }] }], durationSeconds: 1 },
    text: 'Links: []',
  }
  on('tool.call', { tool: 'WebSearch' }, () => local)
  const world = engine(on, { pages: () => BLOG_HTML })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  await $.tool.call(webSearch({ query: 'admin' }))
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'hit:1:0' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: 'The page could not be fetched: IP addresses are not opened' })).toBeDefined()
  await ui.press({ key: 'back' })
  await ui.press({ key: 'hit:1:1' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: 'The page could not be fetched: local network addresses are not opened' })).toBeDefined()
  expect(world.fetches()).toBe(0)
  await ui.unmount()
})

test('the reading column spans the pane; every hover lights only its own box', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: 'https://without.boats/blog/why-async-rust/', prompt: 'x' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 100, scroll: { offset: 1, bodyRows: 400 } } })
  await world.clock.advance(5)
  const drawn = JSON.stringify(await ui.drawn())
  // The pane's 100 columns less 2 of padding each side.
  expect(drawn).toMatch(/"marginTop":\d+,"width":96\},"children":\[\{"type":"Markdown"/)
  // A hover Box with no key would take the whole chrome as its scope and light with all the others.
  const tree = await ui.drawn()
  const unkeyed: string[] = []
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return
    const node = n as { type?: string; props?: { key?: string }; hover?: unknown; children?: unknown[] }
    if (node.type === 'Box' && node.hover && !node.props?.key) unkeyed.push(JSON.stringify(node.props))
    for (const c of node.children ?? []) walk(c)
  }
  walk(tree)
  expect(unkeyed).toEqual([])
  await ui.unmount()
})

test("WebFetch's own pageText mark: the model read the page's own text", async ($, on) => {
  on('tool.call', { tool: 'WebFetch' }, () => ({ result: { ...FETCH_RESULT.result, result: 'the page itself, as text', pageText: true }, text: 'the page itself, as text' }))
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: 'https://without.boats/blog/why-async-rust/', prompt: 'x' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: "The model read 24 characters: the page's own text (for a long page, its start, then a summary of the rest) (below, verbatim)." })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'the page itself, as text' })).toBeDefined()
  await ui.unmount()
})

test('a right-to-left title (Arabic, with harakat and a bidi control) stays inside its tab', async ($, on) => {
  const ARABIC = '\u202bتَحْلِيلُ أَدَاءِ لُغَةِ رَسْت فِي البَرْمَجَةِ المُتَزَامِنَةِ لِلْأَنْظِمَةِ الكَبِيرَةِ\u202c'
  on('tool.call', { tool: 'WebFetch' }, (_, e) => fetchAnswer(String(e.url), fetchedText(String(e.url), BLOG_MD.replace('Why async Rust — without.boats', ARABIC))))
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: 'https://example.ar/article', prompt: 'x' })
  await $.tool.call({ tool: 'WebFetch', url: 'https://tokio.rs/', prompt: 'x' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 160 } })
  await world.clock.advance(5)
  await ui.press({ key: 'tab:item:1' })
  await world.clock.advance(5)
  const lines = ((await ui.find({ key: 'tab:item:1' }))?.text ?? '').split('\n')
  // The title cut to its 14 cells (a letter with its marks is one cell), so the tab's middle row
  // is exactly as wide as its frame: no bidi control left, ✕ still drawn beside it.
  expect(lines.map(l => cellWidth(l))).toEqual([20, 20, 20])
  const label = lines[1]!.slice(6)
  expect(cellWidth(label)).toBe(14)
  expect(label).toMatch(/…\s*$/)
  expect(label).not.toMatch(/[\u202a-\u202e]/)
  expect(await ui.find({ key: 'close:tab:item:1' })).toBeDefined()
  expect(await ui.find({ key: 'close:tab:item:2' })).toBeDefined()
  // ✕: a Button of its own, three rows like the tab, its hover box its own, the glyph centred in its row.
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toContain('"key":"closebox:tab:item:1","width":4,"flexShrink":0')
  expect((await ui.find({ key: 'close:tab:item:1' }))?.text).toBe('───╮\n ✕ │\n───╯')
  await ui.unmount()
})

test('bibliography: /sourcecheck-bib writes the file; the tree\'s button copies it', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  await $.tool.call(webSearch({ query: 'rust async runtime' }))
  await $.tool.call({ tool: 'WebFetch', url: 'https://without.boats/blog/why-async-rust/', prompt: 'x' })
  await world.clock.advance(1)
  await $.turn.complete({ answer: 'See https://without.boats/blog/why-async-rust/', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

  const run = await $.command.run({ command: 'sourcecheck-bib', args: 'bib', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } } as never)
  expect(run.text).toMatch(/^Bibliography written: bibliography-rust-async-runtime-\d{8}-\d{4}\.bib \(1 source\)$/)
  const file = [...world.files.entries()].find(([path]) => path.endsWith('.bib'))
  expect(file?.[1]).toContain('url = {https://without.boats/blog/why-async-rust/}')
  expect(file?.[1]).not.toContain('note =')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'bibliography' })
  expect(world.copies[0]).toContain('## Sources read')
  expect(world.toasts.at(-1)).toMatch(/^Bibliography copied to the clipboard \(1 source\)/)
  await ui.unmount()
})

test('a JS-only page says so in the detail', async ($, on) => {
  on('tool.call', { tool: 'WebFetch' }, (_, e) => fetchAnswer(String(e.url), fetchedText(String(e.url), 'App\n\nLoading…')))
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'WebFetch', url: 'https://app.example', prompt: 'x' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await world.clock.advance(5)
  expect(await ui.find({ type: 'Text', text: /it may need JavaScript/ })).toBeDefined()
  await ui.unmount()
})

test('history: a saved trace opens read-only after a restart', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  await $.tool.call(webSearch({ query: 'first research' }))
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

  const run = await $.command.run({ command: 'sourcecheck-history', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } } as never)
  expect(run.text).toContain('Past trails are in the pane (1)')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const rows = await ui.findAll({ type: 'Button' })
  const entry = rows.find(r => r.key?.startsWith('trace:'))
  expect(entry?.text).toContain('"first research"')
  expect(entry?.text).toContain('(this session)')
  expect(world.files.size).toBe(1)
  await ui.unmount()
})

test('a call its loop ended without a result reads as an error, not "reading…" forever; another loop’s stays open', async ($, on) => {
  on('tool.call', { tool: 'WebFetch' }, () => new Promise(() => undefined))
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'r', turnId: 't1' })
  void $.tool.call({ tool: 'WebFetch', url: 'https://a.example/', prompt: 'x', agentId: 'agent-1' } as never)
  void $.tool.call({ tool: 'WebFetch', url: 'https://b.example/', prompt: 'x', agentId: 'agent-2' } as never)
  await world.clock.advance(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const count = async (pattern: string) => {
    await ui.press({ key: 'tab:list' })
    return JSON.stringify(await ui.drawn()).split(pattern).length - 1
  }
  // Each row's status shows up a fixed number of times in the drawing: compare before and after.
  const both = await count('⏳ reading…')
  expect(both).toBeGreaterThan(0)
  // Subagent 1 finishes its turn: its open call is settled; subagent 2 is still working.
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'agent-1' } as never)
  await world.clock.advance(1)
  expect(await count('no result')).toBeGreaterThan(0)
  expect(await count('⏳ reading…')).toBe(both / 2)
  await ui.unmount()
})
