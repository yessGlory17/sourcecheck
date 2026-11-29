// Builds the tree the pane draws: per loop (main, then each subagent in the
// order it first appeared), searches with their hits, the pages Claude opened
// from those hits nested under them, the hits it skipped as dim leaves.
// Pure; no I/O.

import type { SearchHit, Trace, TraceItem } from '../types'
import { domainOf, normalizeUrl } from './urls'

export type FetchEntry = { type: 'fetch'; item: TraceItem; title: string; fromQuery?: string }
export type HitEntry = { type: 'hit'; hit: SearchHit; index: number }
export type MoreEntry = { type: 'more'; count: number }
export type SearchEntry = {
  type: 'search'
  item: TraceItem
  opened: number
  children: (FetchEntry | HitEntry | MoreEntry)[]
}
export type TreeEntry = SearchEntry | FetchEntry
export type TreeGroup = { agentId?: string; label?: string; entries: TreeEntry[] }

/** Unopened hits listed under a search before the rest fold into "+N". */
export const MAX_SKIPPED_SHOWN = 3

/** Short display form of a URL: host + path, no scheme, no trailing slash. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url)
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')
    return `${u.hostname.replace(/^www\./, '')}${path}`
  } catch {
    return url
  }
}

/** The best title for a fetch row: a search hit's title, the page's own, else the URL. */
export function titleFor(trace: Pick<Trace, 'items'>, item: TraceItem): string {
  if (item.pageTitle) return item.pageTitle
  if (item.url) {
    const key = normalizeUrl(item.url)
    for (const other of trace.items) {
      const hit = other.results?.find(r => normalizeUrl(r.url) === key)
      if (hit && hit.title && hit.title !== hit.url) return hit.title
    }
    return shortUrl(item.url)
  }
  return '(no address)'
}

/** First sentence (or the first ~140 chars) of a summary: the "learned" line. */
export function firstLine(text: string | undefined, max = 140): string {
  if (!text) return ''
  const flat = text.replace(/^#+\s*/gm, '').replace(/[*_`>]/g, '').replace(/\s+/g, ' ').trim()
  const sentence = flat.match(/^.+?[.!?…](?=\s|$)/u)?.[0] ?? flat
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence
}

export function buildTree(trace: Pick<Trace, 'items' | 'agents'>): TreeGroup[] {
  const groups: TreeGroup[] = []
  const groupOf = new Map<string, TreeGroup>()
  for (const item of trace.items) {
    const key = item.agentId ?? ''
    if (!groupOf.has(key)) {
      const group: TreeGroup = item.agentId
        ? { agentId: item.agentId, label: item.agentLabel ?? trace.agents[item.agentId] ?? '#?', entries: [] }
        : { entries: [] }
      groupOf.set(key, group)
      groups.push(group)
    }
  }
  // Main loop first, then subagents in order of appearance.
  groups.sort((a, b) => (a.agentId === undefined ? -1 : b.agentId === undefined ? 1 : 0))

  for (const group of groups) {
    const items = trace.items.filter(i => (i.agentId ?? '') === (group.agentId ?? ''))
    const searches = items.filter(i => i.kind === 'search')
    // Each fetch goes under the latest earlier search of its loop that returned its URL.
    const parentOf = new Map<string, TraceItem>()
    for (const fetch of items.filter(i => i.kind === 'fetch' && i.url)) {
      const key = normalizeUrl(fetch.url ?? '')
      const parent = [...searches]
        .reverse()
        .find(s => Number(s.id) < Number(fetch.id) && s.results?.some(r => normalizeUrl(r.url) === key))
      if (parent) parentOf.set(fetch.id, parent)
    }
    for (const item of items) {
      if (item.kind === 'fetch') {
        if (!parentOf.has(item.id)) group.entries.push({ type: 'fetch', item, title: titleFor(trace, item) })
        continue
      }
      const children: SearchEntry['children'] = []
      const mine = items.filter(f => parentOf.get(f.id)?.id === item.id)
      const used = new Set<string>()
      let skippedShown = 0
      let skippedHidden = 0
      for (const [index, hit] of (item.results ?? []).entries()) {
        const key = normalizeUrl(hit.url)
        const fetches = mine.filter(f => normalizeUrl(f.url ?? '') === key && !used.has(f.id))
        if (fetches.length) {
          for (const f of fetches) {
            used.add(f.id)
            children.push({ type: 'fetch', item: f, title: titleFor(trace, f), fromQuery: item.query })
          }
        } else if (skippedShown < MAX_SKIPPED_SHOWN) {
          children.push({ type: 'hit', hit, index })
          skippedShown++
        } else {
          skippedHidden++
        }
      }
      if (skippedHidden > 0) children.push({ type: 'more', count: skippedHidden })
      group.entries.push({ type: 'search', item, opened: used.size, children })
    }
  }
  return groups
}

/** For a fetch row: the query of the search it was opened from, if any. */
export function sourceQueryOf(trace: Pick<Trace, 'items' | 'agents'>, itemId: string): string | undefined {
  for (const group of buildTree(trace)) {
    for (const entry of group.entries) {
      if (entry.type !== 'search') continue
      if (entry.children.some(c => c.type === 'fetch' && c.item.id === itemId)) return entry.item.query
    }
  }
  return undefined
}

export { domainOf }
