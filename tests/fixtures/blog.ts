// A personal blog post: header/nav chrome, one <article>, comments below.
export const BLOG_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Why async Rust &mdash; without.boats</title>
<style>body{font-family:serif}</style><script>window.dataLayer=[];</script></head>
<body>
<header class="site-header"><a href="/">without.boats</a><nav><a href="/blog">Blog</a> <a href="/about">About</a></nav></header>
<article>
  <header><h1>Why async Rust?</h1><p class="meta">Posted October 15, 2023</p></header>
  <p>Async/await syntax in Rust was initially released to much fanfare and excitement. To quote Hacker News at the time: &ldquo;This is going to open the flood gates.&rdquo;</p>
  <p>The design of async Rust uses stackless coroutines, which compile each async function into a state machine. This means a future in Rust has a size known at compile time and needs no heap allocation.</p>
  <figure><img src="/img/state-machine.jpg" alt="A future compiled to a state machine" width="800" height="400"></figure>
  <img src="/img/diagram.png" alt="Runtime layers" width="640" height="480">
  <img src="/img/missing.jpg" alt="A missing picture" width="640" height="480">
  <img src="/static/logo.png" alt="without.boats logo">
  <h2>The runtime question</h2>
  <p>Rust does not ship a runtime in the standard library. Instead, crates such as Tokio and smol provide executors, and Tokio is used by roughly 80% of async projects.</p>
  <ul><li>Tokio: multi-threaded, work-stealing scheduler.</li><li>smol: small and simple, built from composable crates.</li></ul>
  <pre><code>#[tokio::main]
async fn main() {
    println!("hello");
}</code></pre>
  <p>Zero-cost futures were the original goal &amp; they remain the defining feature of the design.</p>
</article>
<section class="comments"><h3>Comments</h3><p>Great post, thanks for writing this all up in such detail!</p></section>
<footer class="site-footer"><p>&copy; 2023 without.boats. All rights reserved.</p></footer>
<script src="/analytics.js"></script>
</body></html>`
