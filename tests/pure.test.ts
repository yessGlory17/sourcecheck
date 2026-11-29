import { describe, expect, test } from 'claude-code/testing'
import { fetchedGist, markdownToBlocks, parseFetched, readableFromFetch, safeHref } from '../lib/page-text'
import { fetchedText } from './fixtures/fetched'
import { tabsAfterClose } from '../hooks/register'
import { cellWidth, cutToWindow, fitCells, measure } from '../lib/measure'
import { windowTabs } from '../views/chrome'

import { parseSearch, searchSummary } from '../lib/parse-search'
import { countsOf, fetchRefFor, finishItem, newTrace, startItem, statusLine } from '../lib/trace'
import { domainOf, extractUrls, normalizeUrl, refusedUrl } from '../lib/urls'
import { toReadable } from '../lib/readable'
import { buildTree, firstLine, sourceQueryOf, titleFor } from '../lib/tree'
import type { Trace } from '../types'

describe('urls', () => {
  test('normalize ignores scheme, www, hash, tracking and trailing slash', async () => {
    expect(normalizeUrl('https://www.Tokio.rs/blog/?utm_source=x#top')).toBe('tokio.rs/blog')
    expect(normalizeUrl('http://tokio.rs/blog')).toBe('tokio.rs/blog')
    expect(normalizeUrl('https://a.com/p?b=2&a=1')).toBe('a.com/p?a=1&b=2')
    expect(normalizeUrl('not a url/')).toBe('not a url')
  })

  test('domainOf', async () => {
    expect(domainOf('https://www.reddit.com/r/rust')).toBe('reddit.com')
  })

  test('extract URLs from an answer: markdown, bare, punctuation, parens', async () => {
    const answer = [
      'Tokio is the default ([announcement](https://tokio.rs/blog/2024)).',
      'See https://without.boats/blog/why-async-rust/, and',
      'https://en.wikipedia.org/wiki/Rust_(programming_language).',
      'Again: https://tokio.rs/blog/2024',
    ].join('\n')
    expect(extractUrls(answer)).toEqual([
      'https://tokio.rs/blog/2024',
      'https://without.boats/blog/why-async-rust/',
      'https://en.wikipedia.org/wiki/Rust_(programming_language)',
    ])
  })
})

describe('parse-search', () => {
  test('the structured record of this build', async () => {
    const record = {
      query: 'rust async',
      results: [
        { tool_use_id: 'srv_1', content: [{ title: 'Tokio', url: 'https://tokio.rs' }, { title: '', url: 'https://smol.rs' }] },
        'Some commentary text from the model.',
      ],
      durationSeconds: 1.2,
    }
    expect(parseSearch(record)).toEqual([
      { title: 'Tokio', url: 'https://tokio.rs' },
      { title: 'https://smol.rs', url: 'https://smol.rs' },
    ])
  })

  test('the model-facing Links text', async () => {
    const text = 'Web search results for query: "x"\n\nLinks: [{"title":"A","url":"https://a.com"},{"title":"B","url":"https://b.com"}]\n\nSummary...'
    expect(parseSearch(undefined, text)).toEqual([
      { title: 'A', url: 'https://a.com' },
      { title: 'B', url: 'https://b.com' },
    ])
  })

  test('snippets kept; duplicates (www, trailing slash, /amp, //) fold into one', async () => {
    const record = {
      results: [
        {
          content: [
            { title: 'A', url: 'https://www.a.com/x/', snippet: 'short' },
            { title: 'A2', url: 'https://a.com/x', snippet: 'a longer snippet here' },
            { title: 'A amp', url: 'https://a.com/x//amp/' },
            { title: 'B', url: 'https://b.com' },
          ],
        },
      ],
    }
    expect(parseSearch(record)).toEqual([
      { title: 'A', url: 'https://www.a.com/x/', snippet: 'a longer snippet here' },
      { title: 'B', url: 'https://b.com' },
    ])
  })

  test('markdown links, then bare URLs, then nothing', async () => {
    expect(parseSearch('[Doc](https://d.com) and [E](https://e.com)')).toEqual([
      { title: 'Doc', url: 'https://d.com' },
      { title: 'E', url: 'https://e.com' },
    ])
    expect(parseSearch(null, 'see https://f.com now')).toEqual([{ title: 'https://f.com', url: 'https://f.com' }])
    expect(parseSearch(null, 'no links at all')).toBe(undefined)
    expect(parseSearch({ results: [] })).toEqual([])
  })
})

describe('trace', () => {
  test('rows, statuses, refs, counts', async () => {
    let t = newTrace('t1', 's1', 0)
    const a = startItem(t, { tool: 'WebSearch', query: 'rust async', now: 0 })
    t = a.trace
    t = finishItem(t, a.id, { now: 900, status: 'ok', results: [{ title: 'Tokio', url: 'https://tokio.rs/blog' }, { title: 'X', url: 'https://x.com' }] })
    const b = startItem(t, { tool: 'WebFetch', url: 'https://tokio.rs/blog/', prompt: 'what', agentId: 'ag', now: 1000 })
    t = finishItem(b.trace, b.id, { now: 2200, status: 'ok', summary: 's' })
    const c = startItem(t, { tool: 'WebFetch', url: 'https://reddit.com/r/rust', prompt: 'p', now: 3000 })
    t = finishItem(c.trace, c.id, { now: 3100, status: 'error', error: 'blocked' })

    expect(t.title).toBe('rust async')
    expect(t.items.map(i => i.id)).toEqual(['1', '2', '3'])
    expect(t.items[1]?.agentLabel).toBe('#1')
    expect(fetchRefFor(t, 'https://tokio.rs/blog', '1')).toBe('2')
    expect(countsOf(t)).toEqual({ searches: 1, fetches: 2, errors: 1, pending: 0 })
    expect(statusLine(t)).toBe('🔍 1 · 📄 2 · ✗ 1')

  })
})

describe('tree', () => {
  const base = (): Trace => {
    let t = newTrace('t', 's', 0)
    const s1 = startItem(t, { tool: 'WebSearch', query: 'q1', now: 0 })
    t = finishItem(s1.trace, s1.id, {
      now: 1,
      status: 'ok',
      results: [
        { title: 'A page', url: 'https://a.com/x' },
        { title: 'B', url: 'https://b.com' },
        { title: 'C', url: 'https://c.com' },
        { title: 'D', url: 'https://d.com' },
        { title: 'E', url: 'https://e.com' },
        { title: 'F', url: 'https://f.com' },
      ],
    })
    const f1 = startItem(t, { tool: 'WebFetch', url: 'https://www.a.com/x/', prompt: 'why', now: 2 })
    t = finishItem(f1.trace, f1.id, { now: 3, status: 'ok', summary: 'First thing learned. Second.' })
    const f2 = startItem(t, { tool: 'WebFetch', url: 'https://direct.org/page', prompt: 'p', now: 4 })
    t = f2.trace
    const s2 = startItem(t, { tool: 'WebSearch', query: 'sub', agentId: 'ag1', now: 5 })
    t = s2.trace
    return t
  }

  test('fetches nest under the search that found them; skipped hits fold after 3', async () => {
    const groups = buildTree(base())
    expect(groups.map(g => g.label)).toEqual([undefined, '#1'])
    const [main, sub] = groups
    const search = main?.entries[0]
    expect(search?.type).toBe('search')
    if (search?.type !== 'search') return
    expect(search.opened).toBe(1)
    expect(search.children.map(c => (c.type === 'fetch' ? `fetch:${c.title}` : c.type === 'hit' ? `hit:${c.hit.title}` : `more:${c.count}`))).toEqual([
      'fetch:A page',
      'hit:B',
      'hit:C',
      'hit:D',
      'more:2',
    ])
    expect(main?.entries[1]).toMatchObject({ type: 'fetch', title: 'direct.org/page' })
    expect(sub?.entries.map(e => e.type)).toEqual(['search'])
  })

  test('titles and the learned line', async () => {
    const t = base()
    const page = t.items[1]
    expect(page && titleFor(t, page)).toBe('A page')
    expect(page && titleFor(t, { ...page, pageTitle: 'Own title' })).toBe('Own title')
    expect(firstLine('## Heading\n**Bold** first sentence. Then more.')).toBe('Heading Bold first sentence.')
    expect(firstLine('x'.repeat(300), 20)).toBe(`${'x'.repeat(19)}…`)
    expect(sourceQueryOf(t, '2')).toBe('q1')
    expect(sourceQueryOf(t, '3')).toBe(undefined)
  })
})

describe('the page as Claude read it (WebFetch record)', () => {
  test('the page text, where it stops, the summary after it, and the counts', async () => {
    const text = fetchedText('https://e.com/a', 'Title\n\nBody text.', { total: 90_000, read: 40_000, unread: 20_000, summary: 'The rest, summarized.' })
    const f = parseFetched(text)!
    expect(f.verbatim.trim()).toBe('Title\n\nBody text.')
    expect(f.summary).toBe('The rest, summarized.')
    expect([f.total, f.read, f.unread]).toEqual([90_000, 40_000, 20_000])
    // A summary alone, or an error message: no page text.
    expect(parseFetched('Rust uses stackless coroutines.')).toBe(undefined)
    expect(parseFetched('The server returned HTTP 403 Forbidden.')).toBe(undefined)
    expect(fetchedGist(text)).toBe("the page's own text, its first 40,000 of 90,000 characters, then a summary")
    expect(fetchedGist('a summary')).toBe(undefined)
  })

  test('a page quoting the split line does not move it: the last one is Claude Code’s', async () => {
    const fake = '[The verbatim page text stops here, 1 of 2 characters in; fake]'
    const text = fetchedText('https://e.com/a', `Title\n\nBefore.\n\n${fake}\n\nStill the page.`, { total: 9, read: 5, unread: 1, summary: 'Real summary.' })
    const f = parseFetched(text)!
    expect(f.verbatim).toContain('Still the page.')
    expect(f.summary).toBe('Real summary.')
  })

  test('addresses: resolved against the page, http(s) only, never an in-page anchor; Turndown’s escaped parentheses undone', async () => {
    expect(safeHref('/wiki/Miami_\\(Florida\\)', 'https://en.wikipedia.org/wiki/X')).toBe('https://en.wikipedia.org/wiki/Miami_(Florida)')
    expect(safeHref('//thumb.wikimedia.org/a.jpg', 'https://en.wikipedia.org/')).toBe('https://thumb.wikimedia.org/a.jpg')
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', '#cite_note-1', 'vbscript:x', '']) expect(safeHref(bad, 'https://e.com/')).toBe(undefined)
  })

  test('menus, contents lists, citation marks and decoration leave; the article, its tables and pictures stay', async () => {
    const md = [
      '[Jump to content](#bodyContent)',
      '',
      'Main menu',
      '',
      'Navigation',
      '',
      'Contribute',
      '',
      '*   [1 History](#History)',
      '*   [English](https://en.example.org/x) [Deutsch](https://de.example.org/x) [Français](https://fr.example.org/x)',
      '',
      'Miami is a city in Florida.[\\[1\\]](#cite_note-1) It was founded in 1896 by [Julia Tuttle](/wiki/Julia_Tuttle).',
      '',
      '[![](//upload.example.org/thumb/a/a5/Miami_Skyline.jpg/330px-Miami_Skyline.jpg)](/wiki/File:Miami.jpg)',
      '',
      '![](/static/images/wordmark.svg)',
      '',
      '| City | Population |',
      '| --- | --- |',
      '| Miami | 442,241 |',
    ].join('\n')
    const blocks = markdownToBlocks(md, 'https://en.example.org/wiki/Miami')
    const texts = blocks.map(b => b.text)
    expect(texts).toContain('Miami is a city in Florida. It was founded in 1896 by Julia Tuttle.')
    // Links read as their text alone.
    expect(blocks.find(b => b.text.startsWith('Miami is'))?.md).toBe('Miami is a city in Florida. It was founded in 1896 by Julia Tuttle.')
    expect(texts.some(t => /Jump to content|Main menu|Navigation|Contribute|History|Deutsch/.test(t))).toBe(false)
    expect(blocks.filter(b => b.kind === 'img').map(b => [b.text, b.src])).toEqual([['Miami Skyline', 'https://upload.example.org/thumb/a/a5/Miami_Skyline.jpg/330px-Miami_Skyline.jpg']])
    expect(blocks.filter(b => b.isRow).length).toBe(2)
  })

  test('no link survives in a record, however it is written: long targets, nested or escaped brackets, references', async () => {
    const md = [
      'Title',
      '',
      `A [x](file:///etc/passwd?${'a'.repeat(2100)}) and [click](https://evil.example/${'b'.repeat(2100)}).`,
      '',
      'B [a [b] c](file:///etc/passwd), C \\\\[d](file:///etc/passwd), D [e][1].',
      '',
      '[1]: file:///etc/shadow',
    ].join('\n')
    const out = readableFromFetch(fetchedText('https://e.com/', md), 'https://e.com/')!.blocks.map(b => b.md ?? '').join('\n')
    // A live `[` is one after an even run of backslashes (none, two, …): none may be left.
    expect(out).not.toMatch(/(^|[^\\])(\\\\)*\[/)
    expect(out).not.toMatch(/\[\d\]:/)
  })

  test('no raw HTML survives in a record either: a tag too long for the tag pattern reads as text', async () => {
    const md = `Title\n\nWords to read here. <img src=x data-pad="${'a'.repeat(600)}" onerror=alert(1)> end.`
    const out = readableFromFetch(fetchedText('https://e.com/', md), 'https://e.com/')!.blocks.map(b => b.md ?? '').join('\n')
    // A live `<` is one after an even run of backslashes: none may be left.
    expect(out).not.toMatch(/(^|[^\\])(\\\\)*</)
  })

  test('linear in the text: a hostile record of unclosed brackets and tags parses at once', async () => {
    const hostile = fetchedText('https://e.com/', 'T\n\n' + '[!['.repeat(40_000) + '<a '.repeat(40_000) + '](('.repeat(40_000))
    const t0 = performance.now()
    readableFromFetch(hostile, 'https://e.com/')
    expect(performance.now() - t0).toBeLessThan(2_000)
  })
})

describe('search hits: web addresses only', () => {
  test('a hit whose address is not http(s) is dropped, so it can neither open nor draw as a link', async () => {
    const record = {
      query: 'q',
      results: [{ tool_use_id: 's', content: [
        { title: 'File', url: 'file:///etc/passwd' },
        { title: 'Script', url: 'javascript:alert(1)' },
        { title: 'App', url: 'vscode://open?x' },
        { title: 'Not an address', url: 'not a url' },
        { title: 'Fine', url: 'https://example.com/a' },
      ] }],
    }
    expect((parseSearch(record, '') ?? []).map(h => h.url)).toEqual(['https://example.com/a'])
  })
})

describe('fetching a page: only public addresses, a parser linear in what it reads', () => {
  test('refusedUrl: the person\'s own machine and network are refused, odd spellings included', async () => {
    for (const ok of ['https://without.boats/blog/', 'http://example.com/a?b=1', 'https://sub.example.co.uk:443/x']) expect(refusedUrl(ok)).toBe(undefined)
    for (const bad of [
      'http://127.0.0.1/', 'http://127.1/', 'http://0x7f.0.0.1/', 'http://2130706433/', 'https://192.168.1.1/x',
      'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://localhost/',
      'http://api.localhost/', 'http://printer.local/', 'http://db.internal/', 'http://intranet/', 'http://example.com:8080/',
      'https://user:pass@example.com/', 'file:///etc/passwd', 'ftp://example.com/', 'javascript:alert(1)', 'not a url',
    ]) expect(refusedUrl(bad)).toBeDefined()
  })

  test('hostile HTML (unclosed comments, tags, quotes, media, deep nesting) parses in linear time, without a crash', async () => {
    const n = 100_000
    const hostile = [
      '<!--'.repeat(n), '<iframe src="https://a.test/x">'.repeat(n / 10), '<video poster="x">'.repeat(n / 5), '<script>'.repeat(n / 5),
      '<title>'.repeat(n / 5), '<head>'.repeat(n / 5), '<meta '.repeat(n / 5), '<link '.repeat(n / 5), '<a '.repeat(n / 3),
      '<a x="'.repeat(n / 5), '<a x=">"'.repeat(n / 2), '<p a=\'>\'b="'.repeat(n / 3), '<div>'.repeat(n / 2), '<pre>'.repeat(n / 2), '<pre>a' + ' '.repeat(n) + 'b</pre>', '<'.repeat(n),
    ]
    for (const html of hostile) {
      const t0 = performance.now()
      toReadable(html, 'https://x.test/')
      expect(performance.now() - t0).toBeLessThan(1_000)
    }
  })
})

describe('closing tabs', () => {
  const t = (url: string) => ({ screen: 'page' as const, page: { url } })
  const tabs = [t('a'), t('b'), t('c'), t('d')]
  const urls = (list: { page?: { url: string } }[]) => list.map(x => x.page?.url)
  test('one, others, right, left, all — around the tab given', async () => {
    expect(urls(tabsAfterClose(tabs, 'one', 'url:b'))).toEqual(['a', 'c', 'd'])
    expect(urls(tabsAfterClose(tabs, 'others', 'url:b'))).toEqual(['b'])
    expect(urls(tabsAfterClose(tabs, 'right', 'url:b'))).toEqual(['a', 'b'])
    expect(urls(tabsAfterClose(tabs, 'left', 'url:b'))).toEqual(['b', 'c', 'd'])
    expect(urls(tabsAfterClose(tabs, 'all', 'url:b'))).toEqual([])
    // On the tree's tab: everything is to its right.
    expect(urls(tabsAfterClose(tabs, 'right', 'list'))).toEqual([])
    expect(urls(tabsAfterClose(tabs, 'left', 'list'))).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('tab strip window', () => {
  const tab = (i: number, isActive = false) => ({ key: `t${i}`, icon: '🌐', label: `Tab number ${i}`, isActive, onPress: () => undefined, onClose: () => undefined })
  test('shows what fits from the start, keeps the active one in view, says what lies either side', async () => {
    const tabs = Array.from({ length: 10 }, (_, i) => tab(i, i === 8))
    const w = windowTabs(tabs, 0, 60)
    expect(w.shown.some(t => t.isActive)).toBe(true)
    expect(w.hasLeft).toBe(true)
    const all = windowTabs(tabs.slice(0, 2), 0, 200)
    expect([all.shown.length, all.hasLeft, all.hasRight]).toEqual([2, false, false])
  })
})

describe('cells', () => {
  test('marks and controls take no cell; emoji and CJK take two; fitCells always fills exactly', async () => {
    expect(cellWidth('abc')).toBe(3)
    expect(cellWidth('تَحْلِيل')).toBe(5) // five letters, three harakat
    expect(cellWidth('\u202bשָׁלוֹם\u202c')).toBe(4)
    expect(cellWidth('🌐x')).toBe(3)
    expect(cellWidth('漢字')).toBe(4)
    for (const text of ['short', 'a much longer title than fits', 'تَحْلِيلُ أَدَاءِ لُغَةِ رَسْت فِي البَرْمَجَةِ', '漢字の長いタイトルです', '🌐🌐🌐🌐🌐🌐🌐🌐']) {
      for (const n of [5, 8, 13]) expect(cellWidth(fitCells(text, n))).toBe(n)
    }
    expect(fitCells('a much longer title', 8)).toBe('a much… ')
    expect(fitCells('\u202eabc\u202c', 5)).toBe('abc  ')
  })
})

describe('a search\'s summary, less its links', () => {
  test('the Links block (brackets inside titles too), the heading and the reminder go; the summary stays', async () => {
    const text = [
      'Web search results for query: "gta 6 lines of code"',
      '',
      'Links: [{"title":"GTA 6 [leak] has 10k lines","url":"https://a.com/x"},{"title":"Second \\"quoted\\" one","url":"https://b.com"}]',
      '',
      'Based on the search results, there is no official number for GTA 6. A 2022 leak shared about 10,000 lines.',
      '',
      'REMINDER: You MUST include the sources above in your response to the user using markdown hyperlinks.',
    ].join('\n')
    expect(searchSummary(text)).toBe('Based on the search results, there is no official number for GTA 6. A 2022 leak shared about 10,000 lines.')
  })
  test('only links: nothing left; no Links block: the text as it was', async () => {
    expect(searchSummary('Links: [{"title":"a","url":"https://a"}]')).toBe('')
    expect(searchSummary('plain summary text')).toBe('plain summary text')
  })
})


describe('cutting a drawing to its window', () => {
  const text = (t: string) => ({ type: 'Text', props: { wrap: 'wrap' }, children: [t] })
  const tree = {
    type: 'Box',
    props: { flexDirection: 'column' },
    children: Array.from({ length: 100 }, (_, i) => ({ type: 'Box', props: { key: `p${i}`, marginTop: 1 }, children: [text(`Paragraph ${i} `.repeat(i % 5 === 0 ? 12 : 1))] })),
  }
  test('far parts become spacers of their height; the layout is the same; near parts stay whole', async () => {
    const full = measure(tree, 40)
    const cut = cutToWindow(tree, full, 100, 160)
    const again = measure(cut, 40)
    expect(again.rows).toBe(full.rows)
    const kids = (cut as { children: { props: { key?: string; height?: number } }[] }).children
    const kept = kids.filter(k => k.props.key !== undefined).map(k => k.props.key)
    const spacers = kids.filter(k => k.props.key === undefined)
    expect(spacers.length).toBeGreaterThan(60)
    // What is kept is what lies in [100, 160].
    for (const key of kept) {
      const top = full.keys.get(key!)!
      expect(top + 20 >= 100 && top <= 160).toBe(true)
    }
    expect(kept.length).toBeGreaterThan(5)
  })
})
