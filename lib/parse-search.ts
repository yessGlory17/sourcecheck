// Turns a WebSearch tool result into a list of hits.
//
// On this build the engine hands the hook the tool's record:
//   { query, results: Array<{ tool_use_id, content: { title, url }[] } | string> }
// The model-facing text (`Links: [{"title":..,"url":..}]`) is the fallback,
// then markdown links, then bare URLs. Never throws.

import type { SearchHit } from '../types'
import { normalizeUrl } from './urls'
export type { SearchHit }

/** Page text kept per hit: what Claude saw in the search, for the pane. */
export const MAX_SNIPPET = 4_000

function fromRecord(record: unknown): SearchHit[] | undefined {
  if (record === null || typeof record !== 'object') return undefined
  const results = (record as { results?: unknown }).results
  if (!Array.isArray(results)) return undefined
  const hits: SearchHit[] = []
  for (const block of results) {
    if (block === null || typeof block !== 'object') continue
    const content = (block as { content?: unknown }).content
    if (!Array.isArray(content)) continue
    for (const hit of content) {
      if (hit === null || typeof hit !== 'object') continue
      const { title, url, snippet, text } = hit as { title?: unknown; url?: unknown; snippet?: unknown; text?: unknown }
      if (typeof url === 'string' && url !== '') {
        const body = typeof snippet === 'string' ? snippet : typeof text === 'string' ? text : undefined
        const one: SearchHit = { title: typeof title === 'string' && title !== '' ? title : url, url }
        if (body && body.trim()) one.snippet = body.length > MAX_SNIPPET ? `${body.slice(0, MAX_SNIPPET)}…` : body
        hits.push(one)
      }
    }
  }
  return hits
}

function fromLinksJson(text: string): SearchHit[] | undefined {
  const hits: SearchHit[] = []
  for (const match of text.matchAll(/Links:\s*(\[[\s\S]*?\])(?=\s*(?:\n|$))/g)) {
    try {
      const list = JSON.parse(match[1] ?? '[]') as unknown
      if (!Array.isArray(list)) continue
      for (const hit of list) {
        const { title, url } = (hit ?? {}) as { title?: unknown; url?: unknown }
        if (typeof url === 'string') hits.push({ title: typeof title === 'string' ? title : url, url })
      }
    } catch {
      // not JSON: try the next format
    }
  }
  return hits.length ? hits : undefined
}

function fromMarkdown(text: string): SearchHit[] | undefined {
  const hits: SearchHit[] = []
  for (const match of text.matchAll(/\[([^\]\n]{1,300})\]\((https?:\/\/[^)\s]+)\)/g)) {
    hits.push({ title: match[1] ?? '', url: match[2] ?? '' })
  }
  return hits.length ? hits : undefined
}

function fromBareUrls(text: string): SearchHit[] | undefined {
  const urls = [...new Set(text.match(/https?:\/\/[^\s"'<>)\]]+/g) ?? [])]
  return urls.length ? urls.map(url => ({ title: url, url })) : undefined
}

/** Whether `url` is a web address (http or https): a hit with any other scheme (file:, javascript:, an app's) is dropped. */
export function isWebUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== ''
  } catch {
    return false
  }
}

/** One hit per page: the same URL (any spelling, `/amp` variants too) keeps its first title and the longest snippet. */
function dedupe(hits: SearchHit[]): SearchHit[] {
  const byKey = new Map<string, SearchHit>()
  for (const hit of hits) {
    if (!isWebUrl(hit.url)) continue
    const key = normalizeUrl(hit.url).replace(/\/+amp$/, '')
    const seen = byKey.get(key)
    if (!seen) byKey.set(key, { ...hit })
    else if (hit.snippet && hit.snippet.length > (seen.snippet?.length ?? 0)) seen.snippet = hit.snippet
  }
  return [...byKey.values()]
}

/** The hits of a WebSearch result, or `undefined` when none could be read. */
export function parseSearch(record: unknown, text?: string): SearchHit[] | undefined {
  try {
    const direct = fromRecord(record)
    if (direct && direct.length) return dedupe(direct)
    const raw = typeof text === 'string' ? text : typeof record === 'string' ? record : ''
    const parsed = fromLinksJson(raw) ?? fromMarkdown(raw) ?? fromBareUrls(raw)
    if (parsed) return dedupe(parsed)
    return direct // [] when the record held no hits, undefined when unreadable
  } catch {
    return undefined
  }
}

/** Where the JSON array that opens at `start` ends (strings and escapes honoured), or -1. */
function arrayEnd(text: string, start: number): number {
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '[') depth++
    else if (c === ']' && --depth === 0) return i
  }
  return -1
}

/**
 * The text a search handed the model, less its link list: the `Links: [...]`
 * blocks, the "Web search results for query" heading and the reminder lines
 * the tool appends. What is left is the summary the search wrote.
 */
export function searchSummary(text: string): string {
  let out = ''
  let at = 0
  for (;;) {
    const m = /Links:\s*\[/.exec(text.slice(at))
    if (!m) break
    const open = at + m.index + m[0].length - 1
    const end = arrayEnd(text, open)
    out += text.slice(at, at + m.index)
    if (end < 0) {
      at = text.length
      break
    }
    at = end + 1
  }
  out += text.slice(at)
  return out
    .split('\n')
    .filter(line => !/^\s*Web search results for query:/i.test(line) && !/^\s*REMINDER:/i.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
