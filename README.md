<h1 align="center">Sourcecheck</h1>

<p align="center">
<b>Claude Code says it read the article. Sometimes it read a "blocked" page.</b><br>
Sourcecheck shows you every search Claude ran, every page it opened, and the exact text the model received, live, beside your terminal.
</p>

<p align="center">
<img alt="Claude Code 2.1.287 or later" src="https://img.shields.io/badge/Claude_Code-2.1.287+-17213A?style=flat-square&labelColor=2952CC">
<img alt="MIT license" src="https://img.shields.io/badge/license-MIT-17213A?style=flat-square&labelColor=2952CC">
<img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-1F8A5B?style=flat-square&labelColor=17213A">
<img alt="No telemetry" src="https://img.shields.io/badge/telemetry-none-1F8A5B?style=flat-square&labelColor=17213A">
</p>

<p align="center">
<img alt="Sourcecheck running beside Claude Code: searches appear live, then a page opens in reader mode" src="assets/sourcecheck-demo.gif" width="100%">
</p>

```
/plugin install sourcecheck --marketplace yessGlory17/sourcecheck
```

<p align="center"><sub>One command inside Claude Code. No dependencies, no telemetry, nothing runs outside Claude Code. <a href="#install">Other install options</a></sub></p>

## The problem

When Claude Code searches the web, your terminal shows a query and a URL. That's it. You don't see:

- **which results it actually opened**, and which it skipped
- **whether the fetch worked**: a 403, a bot wall or a login page still comes back as "text", and Claude summarizes it
- **what the model really received**: WebFetch hands Claude the start of a long page plus a *model-written summary* of the rest, so a "quote" may never have been on the page

You trust the answer, cite it, ship it. Sourcecheck lets you check first.

## What you get

| | |
| :-- | :-- |
| 🌳 **The whole trail** | Every search and every page Claude opened or skipped, in one tree. Subagents get their own branches. `?` shows why Claude opened a page, `✎` what it took from it. |
| 🔎 **Failed reads, exposed** | HTTP status, redirects, duration and the verbatim text the model got. If Claude read an error page instead of the article, you see it. |
| 📖 **Reader mode** | The page exactly as Claude read it, from Claude Code's own record. Nothing is fetched again. On long pages, a marker shows where the real page text ends and the AI summary begins. |
| ⚡ **Live** | The pane follows Claude from page to page while it researches. |
| 📚 **Export** | `/sourcecheck-bib` writes everything Claude read as Markdown, BibTeX or plain text. `/sourcecheck-history` reopens any past trail. |

## Install

Requires Claude Code **2.1.287 or later**. In a Claude Code session:

```
/plugin install sourcecheck --marketplace yessGlory17/sourcecheck
```

<details>
<summary>From your shell, an older Claude Code, or a local clone</summary>
<br>

From your shell (Claude Code 2.1.292 or later):

```sh
claude plugin install sourcecheck --marketplace yessGlory17/sourcecheck
```

On an older version, add the marketplace first: `/plugin marketplace add yessGlory17/sourcecheck`, then `/plugin install sourcecheck@sourcecheck`.

To try it from a clone without installing: `claude --plugin-dir ./sourcecheck`.

</details>

Then ask Claude anything that needs the web, like *"what changed in the latest Node.js release?"* The pane opens by itself on the first search.

> [!TIP]
> The pane opens by itself in terminals at least 144 columns wide. In a narrower one, type `/sourcecheck` to open it.

## Commands

| Command | What it does |
| :-- | :-- |
| `/sourcecheck` | Opens or closes the pane. |
| `/sourcecheck-history` | Opens the list of saved research trails. |
| `/sourcecheck-bib [md\|bib\|txt]` | Writes the bibliography to a file in the working folder. |
| `/sourcecheck-clear` | Resets this session's live trail, after asking. Older trails stay in history. |
| `/sourcecheck-images [on\|off]` | Shows or hides pictures. Off by default; asks before turning on (see [privacy](#privacy)). |

Click the pane or focus it with <kbd>ctrl</kbd>+<kbd>x</kbd> <kbd>tab</kbd>. Move with <kbd>Tab</kbd> and the arrow keys, press <kbd>Enter</kbd> to open.

## Privacy

**It only watches.** Sourcecheck never changes tool results or Claude's behaviour, runs no programs, and sends no analytics or telemetry. If the pane fails, the research carries on.

<details>
<summary><b>Exactly what Sourcecheck sends, runs and stores</b></summary>
<br>

- **Runs:** no programs, no scripts, no package installs. Only the plugin's own TypeScript, inside Claude Code.
- **Pages Claude read:** shown from Claude Code's own WebFetch record. No request is made.
- **Pages Claude did not open** (a search hit, or a WebFetch that returned only a summary): when the pane shows one, it sends **one HTTP GET for the page's HTML** to that page's own site, through Claude Code's `$.http.fetch`, and labels it as not what Claude read. The request asks for at most 2 MB, uncompressed. Pictures, icons and scripts named in the page are never fetched. Addresses on your own machine or network (IP addresses, `localhost`, `.local`/`.internal` names, non-standard ports) are refused. A call you refused at its permission prompt is never fetched.
- **Pictures, off by default:** only after `/sourcecheck-images on`, which first asks you to confirm. Every picture is then fetched by [wsrv.nl](https://wsrv.nl), a free, open-source image proxy. wsrv.nl sees your IP address and the address of each picture shown, and keeps logs for 7 days. Nothing else goes to it.
- **Stores:** each research trail as a JSON file under the plugin's data folder (`CLAUDE_PLUGIN_DATA/traces/`, else `~/.claude/sourcecheck/traces/`), including up to 60,000 characters of what the model read per call; at most 200 trails. `/sourcecheck-bib` writes a bibliography file into the working folder when you run it.
- **Sends nowhere else:** no analytics, no telemetry, no accounts, no credentials.

</details>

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

Sourcecheck only watches, so it must not slow Claude down. `tests/perf.test.tsx` measures a realistic, heavy session and holds budgets:

- **Tool calls:** the hook holds each WebSearch/WebFetch call only to pass its result on; the row is recorded in an ordered queue nothing waits on.
- **Pages:** read from the call's record, not fetched. A 600-paragraph page parses in about 15 ms, and every pattern the parser uses is linear in its input.
- **Scrolling:** the content and its measurement are rebuilt only when what they show changes. Only the area around the visible window is handed to the engine.
- **Trail size:** the texts the model read are kept in separate state values, one per row. The trail object carries only the short start the tree shows.

</details>

<details>
<summary><b>Known limits</b></summary>
<br>

> [!IMPORTANT]
> **Marks are approximate.** A WebFetch result is Claude's summary, not the page itself. Matching relies on word and short-phrase overlap, not meaning.

- **What Claude read, or what the pane fetched.** A page in a WebFetch record is shown as Claude read it. For a long page, WebFetch hands over its start and a summary of the rest; the pane marks where one ends and the other begins. A page Claude did not open is fetched by the pane when you open it: it may differ from what Claude would have seen (changed since, varies per visitor, bot protection).
- **The pane's own requests.** One GET for a page's HTML, only when you open a page Claude did not read, never for a call refused at its permission prompt. Addresses on your own machine or network (IP addresses, `localhost`, `.local`/`.internal` names, non-standard ports) are refused. A public name that resolves to a private address is not caught.
- **The record's format is Claude Code's.** If a future version stops putting the page text in the result, the pane says it has no page text rather than guessing.
- **Sites that run on JavaScript** and pages behind a sign-in give WebFetch little or no text. The pane says so.
- **Pane width** is capped by Claude Code at 45% of the terminal. Opening by itself needs a terminal at least 144 columns wide.
- Tested in the terminal (CLI) only.

</details>

## Caught Claude reading the wrong thing?

That's the story this project exists for. [Open an issue](https://github.com/yessGlory17/sourcecheck/issues/new) with a screenshot of the trail: blocked sites, summaries passed off as quotes, pages that were never opened. The best ones go into this README.

Feature requests and bug reports are welcome too. If Sourcecheck saved you from trusting a bad answer, a ⭐ helps other Claude Code users find it.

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
