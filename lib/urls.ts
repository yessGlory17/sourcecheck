// URL helpers: normalization for matching, domain display, and extraction
// of URLs from free text (the model's final answer).

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src)$/i

/** A comparison key: scheme-less, `www.`-less, no hash, no tracking params, no trailing slash. */
export function normalizeUrl(raw: string): string {
  const text = raw.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return text.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[#].*$/, '').replace(/\/+$/, '')
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const port = url.port && url.port !== '80' && url.port !== '443' ? `:${url.port}` : ''
  const params: string[] = []
  url.searchParams.forEach((value, key) => {
    if (!TRACKING.test(key)) params.push(`${key}=${value}`)
  })
  params.sort()
  let path = url.pathname.replace(/\/+$/, '').replace(/\/{2,}/g, '/')
  try {
    path = decodeURI(path)
  } catch {
    // keep as is
  }
  return `${host}${port}${path}${params.length ? `?${params.join('&')}` : ''}`
}

/** `tokio.rs`, `without.boats`: the host without `www.`, or the raw text when it is no URL. */
export function domainOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '')
  } catch {
    return raw.replace(/^https?:\/\//, '').split('/')[0] ?? raw
  }
}

/** Host names that stay on the person's machine or network, never the public web. */
const LOCAL_SUFFIX = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|home\.arpa|corp|private|arpa)$/i

/**
 * Why the pane will not fetch `raw`, or undefined when it may: a public web
 * address only. The pane fetches from the person's machine, so an address on
 * their own network (an IP literal, `localhost`, a one-label or
 * `.local`/`.internal` name, a port other than 80/443) is refused, as are
 * credentials in the URL. A public name that resolves to a private address is
 * not caught here: there is no DNS lookup before the request.
 */
export function refusedUrl(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'not a valid address'
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'http(s) addresses only'
  if (url.username || url.password) return 'addresses with credentials are not opened'
  if (url.port) return 'only the standard web ports are opened'
  const host = url.hostname.toLowerCase().replace(/\.+$/, '')
  // WHATWG URL writes every IPv4 spelling (0x7f.1, 2130706433, 127.1) as a dotted quad; IPv6 keeps its brackets.
  if (host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return 'IP addresses are not opened'
  if (!host.includes('.') || LOCAL_SUFFIX.test(host)) return 'local network addresses are not opened'
  return undefined
}

const URL_RE = /https?:\/\/[^\s<>"'`\]\[{}|\\^]+/gi
const TRAILING = /[.,;:!?)’”'"*_>]+$/

/** Every http(s) URL in `text`, in order, de-duplicated, with trailing punctuation removed. */
export function extractUrls(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0]
    // Keep a closing paren only when the URL itself opened one (wiki links).
    while (TRAILING.test(url)) {
      const last = url[url.length - 1]
      if (last === ')' && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break
      url = url.slice(0, -1)
    }
    const key = normalizeUrl(url)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(url)
    }
  }
  return out
}
