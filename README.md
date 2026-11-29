<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img alt="Sourcecheck: see what Claude reads on the web." src="assets/banner-light.svg" width="100%">
</picture>

<p align="center">
  <img alt="Claude Code 2.1.287 or later" src="https://img.shields.io/badge/Claude_Code-2.1.287+-17213A?style=flat-square&labelColor=2952CC">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-17213A?style=flat-square&labelColor=2952CC">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-1F8A5B?style=flat-square&labelColor=17213A">
</p>

Claude says it searched the web. Which pages did it actually open? Did a site block it, so that it summarized an error message? Was the sentence it quoted really on the page?

Sourcecheck opens Claude's research in a browser beside your terminal. Searches show up as Claude sends them, every page sits under the search that found it, and one click shows the page as Claude read it, readable.

<p align="center">
  <img alt="Sourcecheck running beside Claude Code: searches appear live, then a page opens in reader mode with its text shown as Claude read it" src="assets/sourcecheck-demo.gif" width="100%">
</p>

## Install

Requires Claude Code **2.1.287 or later**. No dependencies.

In a Claude Code session:

```
/plugin install sourcecheck --marketplace yessGlory17/sourcecheck
```

Or from your shell (Claude Code 2.1.292 or later):

```sh
claude plugin install sourcecheck --marketplace yessGlory17/sourcecheck
```

On an older version, add the marketplace first: `/plugin marketplace add yessGlory17/sourcecheck`, then `/plugin install sourcecheck@sourcecheck`.

Then ask Claude anything that needs the web, like *"what changed in the latest Node.js release?"* The pane opens by itself on the first search.

To try it from a clone without installing: `claude --plugin-dir ./sourcecheck`.

> [!TIP]
> The pane needs a terminal at least 144 columns wide to open by itself. In a narrower one, a notice appears instead; type `/sourcecheck` to open it anyway.

## Why you'll keep it open

**Check the sources before you trust the answer.** Every search, every page opened and every page skipped stays in one tree. `?` shows why Claude opened a page and `✎` what it took from it. Subagents get their own branches.

**Catch the reads that failed.** Sourcecheck shows Claude Code's own record of each fetch: HTTP status, redirects, duration, and the exact text the model received. When a site blocked Claude, you see that it read an error page, not the article.

**Read the page exactly as Claude read it.** Reader mode shows the text WebFetch handed Claude, taken from Claude Code's own record: headings, highlighted code and tables, with menus left out and links reduced to their text. Nothing is fetched again, so what you read is what Claude read. On a long page you see where the page's own text stops and the model-written summary of the rest begins.

**Follow along live.** While Claude reads, the pane switches to the page it's on, and the page shows as soon as WebFetch returns.

**Take the sources with you.** Export everything Claude read as Markdown, BibTeX or plain text with `/sourcecheck-bib`. Every trail is saved, and `/sourcecheck-history` reopens old ones as the same tree.

It only watches. A page Claude read is shown from Claude Code's record, with no request at all. A page Claude did not open (a search hit) is fetched as HTML, in one request, when you open it, and is labelled as not what Claude read. Sourcecheck never fetches a picture, an icon or a script, runs no program, and never changes tool results or Claude's behaviour. If the pane fails, the research carries on.

> [!NOTE]
> **Coming from Araştırma İzi?** The mod used to be called `arastirma-izi`. On its first start, Sourcecheck copies the trails saved under the old name into its own history. The old files are left untouched.

## What Sourcecheck sends, runs and stores

- **Runs:** no programs, no scripts, no package installs. Only the plugin's own TypeScript, inside Claude Code.
- **Pages Claude read:** shown from Claude Code's own WebFetch record. No request is made.
- **Pages Claude did not open** (a search hit, or a WebFetch that returned only a summary): when the pane shows one, it sends **one HTTP GET for the page's HTML** to that page's own site, through Claude Code's `$.http.fetch`. The request asks for at most 2 MB, uncompressed. Pictures, icons and scripts named in the page are never fetched. Addresses on your own machine or network (IP addresses, `localhost`, `.local`/`.internal` names, non-standard ports) are refused. A call you refused at its permission prompt is never fetched.
- **Pictures, off by default:** only after `/sourcecheck-images on`, which first asks you to confirm. Every picture is then fetched by [wsrv.nl](https://wsrv.nl), a free, open-source image proxy. wsrv.nl sees your IP address and the address of each picture shown, and keeps logs for 7 days. Nothing else goes to it.
- **Stores:** each research trail as a JSON file under the plugin's data folder (`CLAUDE_PLUGIN_DATA/traces/`, else `~/.claude/sourcecheck/traces/`), including up to 60,000 characters of what the model read per call; at most 200 trails. `/sourcecheck-bib` writes a bibliography file into the working folder when you run it.
- **Sends nowhere else:** no analytics, no telemetry, no accounts, no credentials.

## Commands

| Command | What it does |
| :-- | :-- |
| `/sourcecheck` | Opens or closes the pane. |
| `/sourcecheck-history` | Opens the list of saved research trails. |
| `/sourcecheck-bib [md\|bib\|txt]` | Writes the bibliography to a file in the working folder. |
| `/sourcecheck-clear` | Resets this session's live trail, after asking. Older trails stay in history. |
| `/sourcecheck-images [on\|off]` | Shows or hides pictures. Off by default. Shown pictures come through the [wsrv.nl](https://wsrv.nl) proxy; you are told what that means and asked before it turns on. |

Click the pane or focus it with <kbd>ctrl</kbd>+<kbd>x</kbd> <kbd>tab</kbd>. Move with <kbd>Tab</kbd> and the arrow keys, press <kbd>Enter</kbd> to open.

## Inside the pane

<details>
<summary><b>Browser bar</b></summary>
<br>

Fixed at the top of the pane; it stays put while the content scrolls.

- **Tabs:** a pinned `🌳 Trail` tab on the left, the pages you open beside it. The whole tab is clickable. Page tabs show 🌐 (no favicon is downloaded).
- **Overflow:** tabs that don't fit are reached with `‹` and `›`. The `⋯` menu closes others, those to the right, those to the left, or all.
- **Toolbar:** `← ↻ →`, the address (`🔒 host/path`), `⧉ copy` to copy the address to the clipboard, and the follow button. The pane opens nothing in your browser from here.

</details>

<details>
<summary><b>Page detail</b></summary>
<br>

1. **Header:** the page's title, address and status (which search it came from, which subagent opened it).
2. **🔎 Did Claude really read this page?** The WebFetch record and the text the model read, verbatim. If the tool failed, it says plainly that the model read an error message instead of the page.
3. **? Claude's question** and **✎ what the model read.**
4. **📖 Reader mode:** the page as Claude read it, from the WebFetch record. The domain, estimated reading time and word count sit on top. If WebFetch handed Claude no page text (only a summary, or an error), the pane fetches the page's HTML itself and says so. Links read as their text; pictures are links.

</details>

<details>
<summary><b>Images and media</b></summary>
<br>

- **Off by default.** Pictures show as their caption and a `↗ open` link, and nothing is downloaded.
- **`/sourcecheck-images on`** shows them, after you have read and accepted this: every picture you see is fetched by [wsrv.nl](https://wsrv.nl), a free, open-source image proxy run by volunteers (servers in the EU), and sent to the pane as a small PNG. wsrv.nl sees your IP address and the address of every picture shown, and keeps these logs for 7 days. The picture's own site sees wsrv.nl, not you. `/sourcecheck-images off` turns it off again.
- The pane never connects to a picture's own site. Pictures on your own network (IP addresses, `.local` names) are never sent to the proxy.
- What the proxy sends back is checked before it is decoded: it must be a PNG no larger than the size asked for (640 × 1280 for real pixels, 288 × 576 for cells). Real pixels on kitty, Ghostty and iTerm2, quadrant cells elsewhere; `SOURCECHECK_IMAGES=pixels` or `blocks` chooses by hand.
- At most 12 pictures per page, three at a time. Decorative pictures (logos, icons, tracking pixels, SVG marks, small thumbnails) are left out.

</details>

<details>
<summary><b>Where data lives</b></summary>
<br>

- Each research trail is written as its own JSON file under `CLAUDE_PLUGIN_DATA/traces/`. Without that folder, `~/.claude/sourcecheck/traces/` is used.
- At most 200 trails are kept; a new one overwrites the oldest.
- A trail keeps, for each call, the text the model read (up to 60,000 characters). For a page that is the page text WebFetch handed Claude. Nothing else from the web is stored.

</details>

<details>
<summary><b>Performance</b></summary>
<br>

The mod only watches, so it must not slow Claude down. `tests/perf.test.tsx` measures a realistic, heavy session and holds budgets:

- **Tool calls:** the hook holds each WebSearch/WebFetch call only to pass its result on; the row is recorded in an ordered queue nothing waits on.
- **Pages:** read from the call's record, not fetched. A 600-paragraph page parses in about 15 ms, and every pattern the parser uses is linear in its input.
- **Scrolling:** the content and its measurement are rebuilt only when what they show changes. Only the area around the visible window is handed to the engine.
- **Trail size:** the texts the model read are kept in separate state values, one per row. The trail object carries only the short start the tree shows.

</details>

## Known limits

> [!IMPORTANT]
> **Marks are approximate.** A WebFetch result is Claude's summary, not the page itself. Matching relies on word and short-phrase overlap, not meaning.

- **What Claude read, or what the pane fetched.** A page in a WebFetch record is shown as Claude read it. For a long page, WebFetch hands over its start and a summary of the rest; the pane marks where one ends and the other begins. A page Claude did not open is fetched by the pane when you open it: it may differ from what Claude would have seen (changed since, varies per visitor, bot protection).
- **The pane's own requests.** One GET for a page's HTML, only when you open a page Claude did not read, never for a call refused at its permission prompt. Addresses on your own machine or network (IP addresses, `localhost`, `.local`/`.internal` names, non-standard ports) are refused. A public name that resolves to a private address is not caught.
- **The record's format is Claude Code's.** If a future version stops putting the page text in the result, the pane says it has no page text rather than guessing.
- **Sites that run on JavaScript** and pages behind a sign-in give WebFetch little or no text. The pane says so.
- **Pane width** is capped by Claude Code at 45% of the terminal. Opening by itself needs a terminal at least 144 columns wide.
- Tested in the terminal (CLI) only.

## Development

```sh
claude plugin validate ./sourcecheck --strict
claude plugin test ./sourcecheck
```

```
hooks/register.tsx   events, commands and pane state
views/               tree, page detail, history, browser bar
lib/                 pure modules: the WebFetch record as reader blocks (page-text), the HTML reader,
                     the picture proxy (wsrv.nl) and PNG decoder, trail model, bibliography
tests/               unit, flow and performance tests; sample pages under fixtures/
```

<br>

<p align="center"><sub>Released under the <a href="LICENSE">MIT license</a>.</sub></p>
