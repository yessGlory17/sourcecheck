// A documentation page: sidebar nav, <main> with headings, code and a table.
export const DOCS_HTML = `<!doctype html><html><head><title>Spawning | Tokio - An asynchronous Rust runtime</title></head>
<body>
<div class="layout">
  <aside class="sidebar"><ul><li><a href="/tokio/tutorial">Tutorial</a></li><li><a href="/tokio/topics">Topics</a></li><li><a href="/tokio/glossary">Glossary</a></li></ul></aside>
  <main class="content">
    <h1>Spawning</h1>
    <p>We are going to shift gears and start working on the Redis server. First, move the client <code>SET</code>/<code>GET</code> code from the previous section to an example file.</p>
    <h2>Accepting sockets</h2>
    <p>The first thing our Redis server needs to do is to accept inbound TCP sockets. This is done by binding <code>tokio::net::TcpListener</code> to port 6379.</p>
    <pre>use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    let listener = TcpListener::bind("127.0.0.1:6379").await.unwrap();
}</pre>
    <h3>Tasks</h3>
    <p>A Tokio task is an asynchronous green thread. Tasks are created by passing an async block to tokio::spawn. Tasks are very lightweight: under the hood, they require only a single allocation and 64 bytes of memory.</p>
    <table><tr><th>Function</th><th>Purpose</th></tr><tr><td>spawn</td><td>Runs a task</td></tr></table>
  </main>
</div>
<footer><p>Built with Next.js. Get Help: <a href="https://discord.gg/tokio">Discord</a></p></footer>
</body></html>`
