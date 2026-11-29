import { describe, expect, test } from 'claude-code/testing'

import { blocksToMarkdown, decodeEntities, escapeMd, textToReadable, toReadable } from '../lib/readable'
import { BLOG_HTML } from './fixtures/blog'
import { DOCS_HTML } from './fixtures/docs'
import { JS_ONLY_HTML } from './fixtures/js-only'
import { NEWS_HTML } from './fixtures/news'

const all = (html: string): string =>
  toReadable(html)
    .blocks.map(b => b.text)
    .join('\n')

describe('readable', () => {
  test('a blog post keeps the article, drops chrome and comments', async () => {
    const r = toReadable(BLOG_HTML)
    expect(r.title).toBe('Why async Rust — without.boats')
    const text = all(BLOG_HTML)
    expect(r.blocks[0]).toMatchObject({ kind: 'h1', text: 'Why async Rust?' })
    expect(text).toContain('stackless coroutines')
    expect(text).toContain('“This is going to open the flood gates.”')
    expect(text).toContain('Zero-cost futures were the original goal & they remain')
    expect(text).not.toContain('window.dataLayer')
    expect(text).not.toContain('All rights reserved')
    expect(text).not.toContain('Great post')
    expect(text).not.toContain('About')
    expect(r.blocks.some(b => b.kind === 'h2' && b.text === 'The runtime question')).toBe(true)
    expect(r.blocks.filter(b => b.kind === 'li').map(b => b.text)).toEqual([
      'Tokio: multi-threaded, work-stealing scheduler.',
      'smol: small and simple, built from composable crates.',
    ])
    const pre = r.blocks.find(b => b.kind === 'pre')
    expect(pre?.text).toContain('async fn main() {\n    println!("hello");')
  })

  test('a docs page prefers <main> and drops the sidebar', async () => {
    const r = toReadable(DOCS_HTML)
    const text = all(DOCS_HTML)
    expect(r.blocks[0]).toMatchObject({ kind: 'h1', text: 'Spawning' })
    expect(text).toContain('binding tokio::net::TcpListener to port 6379')
    expect(text).not.toContain('Glossary')
    expect(text).not.toContain('Built with Next.js')
    expect(r.blocks.some(b => b.kind === 'h3' && b.text === 'Tasks')).toBe(true)
    expect(text).toContain('Function | Purpose')
    expect(r.blocks.find(b => b.kind === 'pre')?.text).toContain('TcpListener::bind("127.0.0.1:6379")')
  })

  test('a news site without <article> finds the densest block', async () => {
    const text = all(NEWS_HTML)
    expect(text).toContain('Rust 2.0 tartışması alevlendi')
    expect(text).toContain("yüzde 62'si standart bir çalışma zamanını destekliyor")
    expect(text).not.toContain('çerez')
    expect(text).not.toContain('REKLAM')
    expect(text).not.toContain('Ekonomi')
    expect(text).not.toContain('İlgili haberler')
    expect(text).not.toContain('En çok okunanlar')
    expect(text).not.toContain('Tüm hakları saklıdır')
  })

  test('a JS-only page comes out empty', async () => {
    const r = toReadable(JS_ONLY_HTML)
    expect(r.blocks).toEqual([])
    expect(r.textLength).toBe(0)
    expect(toReadable('').blocks).toEqual([])
  })

  test('entities decode, numeric and named', async () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &#39;x&#39; &#x2014; &nbsp;&hellip; &bogus;')).toBe("a & b <c> 'x' —  … &bogus;")
  })

  test('unclosed tags and stray end tags do not throw', async () => {
    const r = toReadable('<body><div><p>First paragraph that is long enough to count here.<p>Second one also long enough to count.</span></div></body>')
    expect(r.blocks.map(b => b.text)).toEqual([
      'First paragraph that is long enough to count here.',
      'Second one also long enough to count.',
    ])
  })

  test('plain text splits on blank lines', async () => {
    expect(textToReadable('one\n\n two  words \n\n\nthree').blocks.map(b => b.text)).toEqual(['one', 'two words', 'three'])
  })

  test('markdown: inline marks, absolute links, images, code fences with language, tables, quotes', async () => {
    const html = `<html><body><article>
      <h1>Title &amp; more</h1>
      <p>Some <strong>bold</strong> and <em>italic</em> text with <code>tokio::spawn</code> and a <a href="/docs/x">relative link</a> here, plus enough words to count.</p>
      <p><img src="a.png" alt="runtime layers"></p>
      <pre><code class="language-rust">fn main() {}</code></pre>
      <ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul>
      <table><tr><th>Name</th><th>Kind</th></tr><tr><td>tokio</td><td>multi*thread</td></tr></table>
      <blockquote><p>Quoted wisdom that is long enough to keep around.</p></blockquote>
      <p>A <a href="javascript:alert(1)">bad link</a> stays text.</p>
    </article></body></html>`
    const md = blocksToMarkdown(toReadable(html, 'https://example.com/blog/post').blocks)
    expect(md).toContain('# Title & more')
    // A link reads as its text alone.
    expect(md).toContain('Some **bold** and *italic* text with `tokio::spawn` and a relative link here')
    expect(md).not.toContain('runtime layers') // images are blocks of their own, not Markdown
    expect(md).toContain('```rust\nfn main() {}\n```')
    expect(md).toContain('- one\n- two\n  - nested')
    expect(md).toContain('| Name | Kind |\n| --- | --- |\n| tokio | multi\\*thread |')
    expect(md).toContain('> Quoted wisdom')
    expect(md).toContain('A bad link stays text.')
  })

  test('escapeMd keeps text literal', async () => {
    expect(escapeMd('# not a heading *x* [y]')).toBe('\\# not a heading \\*x\\* \\[y\\]')
    expect(escapeMd('1. not a list')).toBe('1\\. not a list')
  })

  test('images: content pictures become blocks with an absolute source; icons, logos, pixels and SVG stay out', async () => {
    const html = `<html><body><article>
      <p>Intro paragraph long enough to keep the article as the root of this page.</p>
      <figure><img src="/img/photo.jpg" alt="The skyline" width="800" height="400"><figcaption>Caption text here.</figcaption></figure>
      <p>Lazy: <img data-src="https://cdn.example.com/lazy.png" src="data:image/gif;base64,R0lGOD" alt="lazy one"></p>
      <img srcset="https://cdn.example.com/s-300.jpg 300w, https://cdn.example.com/s-800.jpg 800w, https://cdn.example.com/s-1600.jpg 1600w" alt="set">
      <img src="/assets/logo.png" alt="Site logo">
      <img src="/x/tiny.png" width="16" height="16" alt="tiny">
      <img src="/x/diagram.svg" alt="a diagram">
      <img src="/img/photo.jpg" alt="The skyline again">
      <p>Outro paragraph that is also long enough to count as text here.</p>
    </article></body></html>`
    const r = toReadable(html, 'https://example.com/news/a')
    const images = r.blocks.filter(b => b.kind === 'img').map(b => [b.src, b.text])
    expect(images).toEqual([
      ['https://example.com/img/photo.jpg', 'The skyline'],
      ['https://cdn.example.com/lazy.png', 'lazy one'],
      ['https://cdn.example.com/s-800.jpg', 'set'],
    ])
    // Decor stays as inline alt text, never as a picture.
    expect(r.blocks.some(b => b.kind !== 'img' && /a diagram/.test(b.md ?? ''))).toBe(true)
    expect(r.blocks.some(b => b.text.includes('Caption text here.'))).toBe(true)
  })

  test('media: a YouTube embed becomes its thumbnail; a video its poster; Vimeo and audio a line saying so (no link)', async () => {
    const html = `<html><head><link rel="icon" href="/fav.png" type="image/png" sizes="32x32"><link rel="icon" href="/fav.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple.png"></head><body><article>
      <p>Intro paragraph long enough to keep the article as the root of this page.</p>
      <iframe width="560" src="https://www.youtube.com/embed/dQw4w9WgXcQ?si=x" title="A talk"></iframe>
      <video controls poster="/poster.jpg"><source src="/clip.mp4"></video>
      <video src="/no-poster.mp4"></video>
      <iframe src="https://player.vimeo.com/video/123" title="Vimeo talk"></iframe>
      <audio src="/pod.mp3"></audio>
      <p>Outro paragraph that is also long enough to count as text here.</p>
    </article></body></html>`
    const r = toReadable(html, 'https://example.com/post')
    const images = r.blocks.filter(b => b.kind === 'img').map(b => [b.src, b.text])
    expect(images).toEqual([
      ['https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', '▶ A talk'],
      ['https://example.com/poster.jpg', '▶ video'],
    ])
    const md = blocksToMarkdown(r.blocks)
    expect(md).toContain('▶ video (cannot play in the pane)')
    expect(md).toContain('▶ Vimeo talk (player.vimeo.com)')
    expect(md).toContain('♪ audio (cannot play in the pane)')
    expect(md).not.toContain('](')
  })

  test('video pages: drawn from their card (thumbnail, title, description, where to watch); a JS-only page gets its card too', async () => {
    const yt = `<html><head><title>x - YouTube</title>
      <meta property="og:title" content="Never Gonna Give You Up">
      <meta property="og:image" content="https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg">
      <meta property="og:description" content="The official video.">
      <meta property="og:site_name" content="YouTube">
      </head><body><div id="app"></div><script>var ytInitialData = {}</script></body></html>`
    const r = toReadable(yt, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(r.isMedia).toBe(true)
    expect(r.title).toBe('Never Gonna Give You Up')
    expect(r.blocks[0]).toMatchObject({ kind: 'img', src: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' })
    expect(r.blocks[1]).toMatchObject({ kind: 'h1', text: 'Never Gonna Give You Up' })
    expect(blocksToMarkdown(r.blocks)).toContain('YouTube video: cannot play in the pane')
    expect(blocksToMarkdown(r.blocks)).not.toContain('](')

    const vimeo = `<html><head><meta property="og:type" content="video.other"><meta property="og:title" content="A Vimeo film"><meta property="og:image" content="https://i.vimeocdn.com/video/1.jpg"></head><body></body></html>`
    const v = toReadable(vimeo, 'https://vimeo.com/76979871')
    expect(v.blocks[0]).toMatchObject({ kind: 'img', src: 'https://i.vimeocdn.com/video/1.jpg', text: '▶ A Vimeo film' })

    // An app page with no text but a card: the card, not "could not open".
    const app = `<html><head><meta property="og:title" content="Dashboard"><meta property="og:description" content="Sign in to see it."></head><body><div id="root"></div></body></html>`
    const a = toReadable(app, 'https://app.example.com/')
    expect(a.isMedia).toBe(true)
    expect(blocksToMarkdown(a.blocks)).toContain('loads with JavaScript')
    // An article keeps its own text.
    expect(toReadable(BLOG_HTML, 'https://without.boats/blog/x').isMedia).toBe(undefined)
  })
})

describe('tables in a narrow pane', () => {
  const page = (rows: string) => `<html><body><article><h1>T</h1><p>${'Body text long enough to be kept as the article. '.repeat(6)}</p><table>${rows}</table></article></body></html>`
  const tablesOf = (html: string, width: number) =>
    blocksToMarkdown(toReadable(html, 'https://e.com/').blocks, width)
      .split('\n\n')
      .filter(part => part.startsWith('|') || part.includes('▦'))

  test('rows left short by rowspan get the widest row’s columns', () => {
    const [table] = tablesOf(page('<tr><th>Year</th><th>A</th><th>B</th></tr><tr><td>2024</td><td>1</td></tr>'), 80)
    expect(table).toBe('| Year | A | B |\n| --- | --- | --- |\n| 2024 | 1 |   |')
  })

  test('a wide table (a climate chart) becomes one line instead of a jumble', () => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const row = (label: string, value: string) => `<tr><th>${label}</th>${months.map(() => `<td>${value}</td>`).join('')}<th>${value}</th></tr>`
    const html = page(`<tr><th>Month</th>${months.map(m => `<th>${m}</th>`).join('')}<th>Year</th></tr>${row('Record high °F (°C)', '88 (31.1)')}${row('Mean daily maximum °F', '76.7 (24.8)')}`)
    expect(tablesOf(html, 72)).toEqual(['*▦ A table of 3 rows × 14 columns, too wide for the pane*'])
    // With room, it stays a table.
    expect(tablesOf(html, 400)[0]).toMatch(/^\| Month \| Jan \|/)
  })

  test('a two-column infobox: a table where it fits, a key: value list where it would not', () => {
    const narrow = page('<tr><th>Developer</th><td>Rockstar Games</td></tr><tr><th>Engine</th><td>RAGE</td></tr>')
    expect(tablesOf(narrow, 72)[0]).toBe('| Developer | Rockstar Games |\n| --- | --- |\n| Engine | RAGE |')
    const wide = page('<tr><th>State</th><td>Florida</td></tr><tr><th>Coordinates</th><td>' + '25°46′27″N 80°11′37″W '.repeat(5) + '</td></tr>')
    const md = blocksToMarkdown(toReadable(wide, 'https://e.com/').blocks, 72)
    expect(md).toContain('- **State**: Florida\n- **Coordinates**: 25°46′27″N')
    expect(md).not.toContain('| --- |')
  })

  test('one column is no table: its rows read as paragraphs', () => {
    const md = blocksToMarkdown(toReadable(page('<tr><th>Miami</th></tr><tr><td>City in Florida</td></tr>'), 'https://e.com/').blocks, 72)
    expect(md).toContain('Miami\n\nCity in Florida')
    expect(md).not.toContain('| Miami |')
  })
})
