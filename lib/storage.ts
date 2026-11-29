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

const MIGRATED_KEY = 'migrated-from-arastirma-izi-v1'

/**
 * The folders the mod kept its traces in before it was renamed Sourcecheck
 * (it was "arastirma-izi"): the old plugin data folder beside this one, and
 * the old fallback under ~/.claude.
 */
async function oldRoots($: $): Promise<string[]> {
  const root = await dataRoot($)
  const roots = new Set<string>()
  const slash = root.lastIndexOf('/')
  const name = root.slice(slash + 1)
  if (name.startsWith('sourcecheck')) roots.add(`${root.slice(0, slash + 1)}arastirma-izi${name.slice('sourcecheck'.length)}`)
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  if (home) roots.add(`${home.replace(/[\\/]+$/, '')}/.claude/arastirma-izi`)
  roots.delete(root)
  return [...roots]
}

/**
 * Once, while the history is empty: the traces saved under the old name are
 * copied into this one's, oldest first, so the newest end up on top. The old
 * files stay where they are. Returns how many were brought over.
 */
export async function migrateOldTraces($: $): Promise<number> {
  try {
    if ((await $.store.get(MIGRATED_KEY)) === true) return 0
    if ((await loadIndex($)).length > 0) {
      await $.store.set(MIGRATED_KEY, true)
      return 0
    }
    const found: { trace: Trace; modelSaw: Record<string, ModelSaw> }[] = []
    const seen = new Set<string>()
    for (const root of await oldRoots($)) {
      const dir = `${root}/traces`
      let entries: { name: string; kind: string }[] = []
      try {
        if (!(await $.fs.exists(dir))) continue
        entries = [...(await $.fs.list(dir))]
      } catch {
        continue
      }
      for (const entry of entries) {
        if (entry.kind !== 'file' || !/^\d+\.json$/.test(entry.name)) continue
        try {
          const parsed = JSON.parse(await $.fs.read(`${dir}/${entry.name}`)) as { trace?: Trace; modelSaw?: Record<string, ModelSaw> }
          const trace = parsed.trace
          if (!trace || typeof trace.id !== 'string' || !Array.isArray(trace.items) || !trace.items.length || seen.has(trace.id)) continue
          seen.add(trace.id)
          found.push({ trace: { ...trace, agents: trace.agents ?? {} }, modelSaw: parsed.modelSaw ?? {} })
        } catch {
          // an unreadable or half-written file: skipped
        }
      }
    }
    found.sort((a, b) => a.trace.startedAt - b.trace.startedAt)
    for (const { trace, modelSaw } of found.slice(-MAX_TRACES)) await saveTrace($, trace, modelSaw)
    await $.store.set(MIGRATED_KEY, true)
    return found.length
  } catch {
    return 0
  }
}

