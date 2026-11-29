// A trace's sources as a bibliography: the pages WebFetch read (each once),
// in the order they were read. Only recorded facts: title, site, address,
// when it was read. Pure; no I/O.

import type { Trace, TraceItem } from '../types'
import { titleFor } from './tree'
import { domainOf, normalizeUrl } from './urls'

export type BibFormat = 'md' | 'bib' | 'txt'

export type BibSource = {
  title: string
  url: string
  site: string
  /** When WebFetch read it (ms). */
  readAt: number
}

/** The pages read successfully, one per address, in the order they were read. */
export function sourcesOf(trace: Pick<Trace, 'items'>): BibSource[] {
  const seen = new Map<string, BibSource>()
  for (const item of trace.items) {
    if (item.kind !== 'fetch' || item.status !== 'ok' || !item.url) continue
    const url = item.finalUrl ?? item.url
    const key = normalizeUrl(url)
    if (seen.has(key)) continue
    seen.set(key, { title: titleFor(trace, item as TraceItem), url, site: domainOf(url), readAt: item.endedAt ?? item.startedAt })
  }
  return [...seen.values()]
}

const pad = (n: number): string => String(n).padStart(2, '0')
const dayOf = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const isoDay = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** An address inside BibTeX braces: `{`, `}`, `\\` and a bare `%` percent-encoded, so it can neither close the field nor start a command or a comment. */
const bibUrl = (url: string): string =>
  url.replace(/%(?![0-9A-Fa-f]{2})|[{}\\]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
/** An address inside Markdown's `<…>`: `<`, `>` and spaces percent-encoded, so it stays one link. */
const mdUrl = (url: string): string => url.replace(/[<> ]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

const mdText = (text: string): string => text.replace(/([\\`*_[\]<>|])/g, '\\$1')
const bibText = (text: string): string => text.replace(/([{}\\])/g, '\\$1').replace(/([%&$#_])/g, '\\$1')

/** A BibTeX key: site, year, a number (unique within the list). */
function bibKey(source: BibSource, index: number): string {
  const site = source.site.replace(/\.[a-z]+$/i, '').replace(/[^a-z0-9]+/gi, '').toLowerCase() || 'source'
  return `${site}${new Date(source.readAt).getFullYear()}_${index + 1}`
}

export function bibliography(trace: Pick<Trace, 'items' | 'title'>, format: BibFormat, now: number): string {
  const sources = sourcesOf(trace)
  const queries = [...new Set(trace.items.filter(i => i.kind === 'search' && i.query).map(i => i.query ?? ''))]

  if (format === 'bib') {
    return sources
      .map((s, i) =>
        [
          `@online{${bibKey(s, i)},`,
          `  title = {${bibText(s.title)}},`,
          `  url = {${bibUrl(s.url)}},`,
          `  urldate = {${isoDay(s.readAt)}},`,
          `  organization = {${bibText(s.site)}},`,
          '}',
        ].join('\n'),
      )
      .join('\n\n')
      .concat(sources.length ? '\n' : '')
  }

  if (format === 'txt') {
    const line = (s: BibSource, i: number) => `${i + 1}. ${s.title}. (n.d.). ${s.site}. Accessed ${dayOf(s.readAt)}. ${s.url}`
    const out: string[] = [`Bibliography: ${trace.title || 'Research'}`, `(${dayOf(now)}, Sourcecheck)`, '']
    if (sources.length) out.push('Sources read', ...sources.map(line), '')
    if (!sources.length) out.push('No pages were read in this trail.', '')
    return out.join('\n')
  }

  const line = (s: BibSource, i: number) => `${i + 1}. **${mdText(s.title)}**. ${mdText(s.site)}. <${mdUrl(s.url)}> (accessed ${dayOf(s.readAt)})`
  const out: string[] = [`# Bibliography: ${mdText(trace.title || 'Research')}`, '', `_${dayOf(now)} · Sourcecheck_`, '']
  if (sources.length) out.push('## Sources read', '', ...sources.map(line), '')
  if (!sources.length) out.push('No pages were read in this trail.', '')
  if (queries.length) out.push('## Searches made', '', ...queries.map(q => `- ${mdText(q)}`), '')
  return out.join('\n')
}

/** The file name a bibliography is written under: the trace's title, the date, the format. */
export function bibliographyFile(trace: Pick<Trace, 'title'>, format: BibFormat, now: number): string {
  const d = new Date(now)
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  const slug = (trace.title || 'research')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'research'
  return `bibliography-${slug}-${stamp}.${format}`
}
