// The trace data model and its pure transitions. The hooks module keeps a
// Trace in `$.state` and writes it through these functions.

import type { ItemStatus, SearchHit, Trace, TraceItem } from '../types'
import { normalizeUrl } from './urls'

/** The tools traced. One place to widen later (MCP search tools: a RegExp on `e.tool`). */
export const TRACED_TOOLS = ['WebSearch', 'WebFetch'] as const
export type TracedTool = (typeof TRACED_TOOLS)[number]
export type { ItemStatus, Trace, TraceItem }

export const MAX_ITEMS = 500
/**
 * What a row keeps of the text the model read: the start, for the tree's
 * one line. The whole text lives apart (one state value per row), so the
 * trace that every redraw reads stays small.
 */
const MAX_SUMMARY = 1_000
const MAX_PROMPT = 4_000
const MAX_RAW = 8_000

export function newTrace(id: string, sessionId: string, now: number): Trace {
  return { id, sessionId, startedAt: now, title: '', items: [], agents: {} }
}

export type CallStart = {
  tool: TracedTool
  toolUseId?: string
  agentId?: string
  turnId?: string
  query?: string
  url?: string
  prompt?: string
  now: number
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text)

/** Adds a pending row; returns the new trace and the row's id. */
export function startItem(trace: Trace, call: CallStart): { trace: Trace; id: string } {
  const id = String((trace.items.length ? Number(trace.items[trace.items.length - 1]?.id ?? 0) : 0) + 1)
  const agents = { ...trace.agents }
  let agentLabel: string | undefined
  if (call.agentId !== undefined) {
    agentLabel = agents[call.agentId] ?? `#${Object.keys(agents).length + 1}`
    agents[call.agentId] = agentLabel
  }
  const item: TraceItem = {
    id,
    kind: call.tool === 'WebSearch' ? 'search' : 'fetch',
    toolUseId: call.toolUseId,
    agentId: call.agentId,
    agentLabel,
    turnId: call.turnId,
    startedAt: call.now,
    status: 'pending',
    query: call.query,
    url: call.url,
    prompt: call.prompt !== undefined ? clip(call.prompt, MAX_PROMPT) : undefined,
  }
  const title = trace.title || clip((call.query ?? call.prompt ?? call.url ?? '').replace(/\s+/g, ' ').trim(), 80)
  const items = [...trace.items, item].slice(-MAX_ITEMS)
  return { trace: { ...trace, title, agents, items }, id }
}

export type CallEnd = {
  now: number
  status: Exclude<ItemStatus, 'pending'>
  results?: SearchHit[]
  rawResult?: string
  summary?: string
  httpCode?: number
  codeText?: string
  bytes?: number
  fetchMs?: number
  finalUrl?: string
  modelChars?: number
  modelKind?: TraceItem['modelKind']
  error?: string
  url?: string
}

export function finishItem(trace: Trace, id: string, end: CallEnd): Trace {
  return {
    ...trace,
    items: trace.items.map(item =>
      item.id !== id
        ? item
        : {
            ...item,
            endedAt: end.now,
            status: end.status,
            results: end.results ?? item.results,
            rawResult: end.rawResult !== undefined ? clip(end.rawResult, MAX_RAW) : item.rawResult,
            summary: end.summary !== undefined ? clip(end.summary, MAX_SUMMARY) : item.summary,
            httpCode: end.httpCode ?? item.httpCode,
            codeText: end.codeText ?? item.codeText,
            bytes: end.bytes ?? item.bytes,
            fetchMs: end.fetchMs ?? item.fetchMs,
            finalUrl: end.finalUrl ?? item.finalUrl,
            modelChars: end.modelChars ?? item.modelChars,
            modelKind: end.modelKind ?? item.modelKind,
            error: end.error !== undefined ? clip(end.error, 500) : item.error,
            url: item.url ?? end.url,
          },
    ),
  }
}

export type Counts = { searches: number; fetches: number; errors: number; pending: number }

export function countsOf(trace: Pick<Trace, 'items'>): Counts {
  const counts: Counts = { searches: 0, fetches: 0, errors: 0, pending: 0 }
  for (const item of trace.items) {
    if (item.kind === 'search') counts.searches++
    else counts.fetches++
    if (item.status === 'error' || item.status === 'denied') counts.errors++
    if (item.status === 'pending') counts.pending++
  }
  return counts
}

/** For a search hit: the row id of a later fetch of the same URL (`→ #3`). */
export function fetchRefFor(trace: Pick<Trace, 'items'>, url: string, after: string): string | undefined {
  const key = normalizeUrl(url)
  return trace.items.find(i => i.kind === 'fetch' && i.url && Number(i.id) > Number(after) && normalizeUrl(i.url) === key)?.id
}

/** Marks every pending row as errored (a trace read back from disk, a turn ended under it). */
/**
 * Calls still waiting for a result end as errors. With `agent`, only that
 * loop's ('main' for the main loop): a subagent still working keeps its own.
 */
export function settlePending(trace: Trace, now: number, error: string, agent?: string): Trace {
  const isOpen = (i: Trace['items'][number]) => i.status === 'pending' && (agent === undefined || (i.agentId ?? 'main') === agent)
  if (!trace.items.some(isOpen)) return trace
  return {
    ...trace,
    items: trace.items.map(i => (isOpen(i) ? { ...i, status: 'error' as const, endedAt: now, error } : i)),
  }
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** The "status" line under the prompt: `🔍 4 · 📄 11 · ✗ 1`. */
export function statusLine(trace: Pick<Trace, 'items'>): string | undefined {
  if (trace.items.length === 0) return undefined
  const c = countsOf(trace)
  return `🔍 ${c.searches} · 📄 ${c.fetches}${c.errors ? ` · ✗ ${c.errors}` : ''}${c.pending ? ' · …' : ''}`
}
