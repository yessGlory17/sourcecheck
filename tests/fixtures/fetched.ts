// What Claude Code's WebFetch hands the model: a line saying what was read,
// then the page's own text (Markdown) between <fetched-web-content> tags; for
// a long page, its start, Claude Code's split line, and a model's summary of
// the rest. The shape of the real records (see lib/page-text).

export function fetchedText(
  url: string,
  markdown: string,
  long?: { total: number; read: number; unread: number; summary: string },
): string {
  if (!long) {
    return `Fetched ${url} from a non-preapproved source (HTTP 200 OK, text/html, ${markdown.length} characters).\n<fetched-web-content>\n${markdown}\n</fetched-web-content>`
  }
  const rest = long.total - long.read
  return [
    `Fetched ${url} from a non-preapproved source (HTTP 200 OK, text/html, ${long.total} characters, truncated to the first ${long.read}, then a model-extracted summary of the rest; the final ${long.unread} characters were not read — to read on, call WebFetch again with the same url and offset: ${long.total - long.unread}).`,
    '<fetched-web-content>',
    markdown,
    '',
    `[The verbatim page text stops here, ${long.read} of ${long.total} characters in; re-fetching this URL at the same offset returns the same split. What follows is a model-extracted summary, for your request, of the remaining ${rest} characters (its final ${long.unread} characters were not read at all).]`,
    long.summary,
    '</fetched-web-content>',
  ].join('\n')
}

/** The blog post of fixtures/blog.ts as WebFetch's Markdown: its title line, the site's menu, the article. */
export const BLOG_MD = `Why async Rust — without.boats

[without.boats](/)[Blog](/blog) [About](/about)

Why async Rust?
===============

Posted October 15, 2023

Async/await syntax in Rust was initially released to much fanfare and excitement. To quote Hacker News at the time: “This is going to open the flood gates.”

The design of async Rust uses stackless coroutines, which compile each async function into a state machine. This means a future in Rust has a size known at compile time and needs no heap allocation.

![A future compiled to a state machine](/img/state-machine.jpg)

![Runtime layers](/img/diagram.png)

![without.boats logo](/static/logo.png)

The runtime question
--------------------

Rust does not ship a runtime in the standard library. Instead, crates such as [Tokio](https://tokio.rs/) and smol provide executors, and Tokio is used by roughly 80% of async projects.

*   Tokio: multi-threaded, work-stealing scheduler.
*   smol: small and simple, built from composable crates.

\`\`\`
#[tokio::main]
async fn main() {
    println!("hello");
}
\`\`\`

Zero-cost futures were the original goal & they remain the defining feature of the design.

### Comments

Great post, thanks for writing this all up in such detail!

© 2023 without.boats. All rights reserved.`
