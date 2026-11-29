// Persistence: an index in `$.store` (shared by every session, 4 MiB in all)
// and one JSON file per trace. `$.fs` has no delete, so trace files live in a
// ring of MAX_TRACES slots: the 201st trace overwrites the oldest file.

import type { EngineInterface } from 'claude-code'
import type { IndexEntry, ModelSaw, Trace } from '../types'
import { countsOf } from './trace'

export type { IndexEntry }

export const MAX_TRACES = 200
const INDEX_KEY = 'index-v1'
const SLOT_KEY = 'next-slot-v1'


type $ = EngineInterface

let cachedDir: string | undefined

/** The mod's own folder: the plugin's data folder, else ~/.claude/sourcecheck. */
export async function dataRoot($: $): Promise<string> {
  if (cachedDir) return cachedDir
  try {
    const env = await $.process.hookEnv()
    const dir = env.CLAUDE_PLUGIN_DATA
    if (dir) return (cachedDir = dir.replace(/\/+$/, ''))
  } catch {
    // no process noun here: fall back
  }
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '.'
  return (cachedDir = `${home.replace(/[\\/]+$/, '')}/.claude/sourcecheck`)
}

/** The folder trace files go in. */
export async function dataDir($: $): Promise<string> {
  return `${await dataRoot($)}/traces`
}

function isEntry(value: unknown): value is IndexEntry {
  if (value === null || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.id === 'string' && typeof v.slot === 'number' && typeof v.startedAt === 'number'
}

export async function loadIndex($: $): Promise<IndexEntry[]> {
  try {
    const raw = await $.store.get(INDEX_KEY)
    return Array.isArray(raw) ? raw.filter(isEntry) : []
  } catch {
    return []
  }
}

/** Writes the trace's file and its index entry; newest first, MAX_TRACES kept. */
export async function saveTrace($: $, trace: Trace, modelSaw: Record<string, ModelSaw> = {}): Promise<IndexEntry[]> {
  if (trace.items.length === 0) return loadIndex($)
  const index = await loadIndex($)
  let entry = index.find(e => e.id === trace.id)
  if (!entry) {
    const next = Number((await $.store.get(SLOT_KEY)) ?? 0)
    const slot = Number.isFinite(next) ? next % MAX_TRACES : 0
    await $.store.set(SLOT_KEY, (slot + 1) % MAX_TRACES)
    entry = { id: trace.id, sessionId: trace.sessionId, title: '', startedAt: trace.startedAt, searches: 0, fetches: 0, errors: 0, slot }
  }
  const counts = countsOf(trace)
  const updated: IndexEntry = {
    ...entry,
    title: trace.title,
    endedAt: trace.endedAt,
    searches: counts.searches,
    fetches: counts.fetches,
    errors: counts.errors,
  }
  const dir = await dataDir($)
  await $.fs.write(`${dir}/${updated.slot}.json`, JSON.stringify({ version: 2, trace, modelSaw }))
  // A slot reused by this trace evicts whatever entry held it before.
  const rest = index.filter(e => e.id !== trace.id && e.slot !== updated.slot)
  const next = [updated, ...rest].sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_TRACES)
  await $.store.set(INDEX_KEY, next)
  return next
}

/** The trace an index entry names (and what the model read in it), or undefined when its file is gone or was reused. */
export async function loadTrace($: $, entry: IndexEntry): Promise<{ trace: Trace; modelSaw: Record<string, ModelSaw> } | undefined> {
  try {
    const dir = await dataDir($)
    const parsed = JSON.parse(await $.fs.read(`${dir}/${entry.slot}.json`)) as { trace?: Trace; modelSaw?: Record<string, ModelSaw> }
    const trace = parsed.trace
    if (!trace || trace.id !== entry.id || !Array.isArray(trace.items)) return undefined
    return { trace: { ...trace, agents: trace.agents ?? {} }, modelSaw: parsed.modelSaw ?? {} }
  } catch {
    return undefined
  }
}

export async function removeFromIndex($: $, id: string): Promise<void> {
  const index = await loadIndex($)
  await $.store.set(INDEX_KEY, index.filter(e => e.id !== id))
}
