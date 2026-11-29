// Traces saved under the mod's old name (arastirma-izi) come over once, when a session starts.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { newTrace, startItem } from '../lib/trace'

const DATA = '/home/test/.claude/plugins/data'
const OLD = `${DATA}/arastirma-izi-inline/traces`
const NEW = `${DATA}/sourcecheck-inline/traces`

function world(on: On, files: Map<string, string>) {
  mock.clock(on, { now: 1_700_000_000_000 })
  mock.store(on)
  mock.env(on, { HOME: '/home/test' })
  on('session.id', () => ({ value: 'new-session' }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: `${DATA}/sourcecheck-inline` } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('fs.exists', (_, e) => ({ value: [...files.keys()].some(p => p === e.path || p.startsWith(`${e.path}/`)) }))
  on('fs.list', (_, e) => ({
    value: [...files.keys()]
      .filter(p => p.startsWith(`${e.path}/`))
      .map(p => ({ name: p.slice(String(e.path).length + 1), kind: 'file', size: 1, mtimeMs: 0, isLink: false })),
  }))
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, String(e.text))
    return { value: undefined }
  })
}

const saved = (id: string, at: number, query: string) => {
  const { trace } = startItem(newTrace(id, 'old-session', at), { tool: 'WebSearch', query, now: at + 1 })
  return JSON.stringify({ version: 2, trace: { ...trace, title: query }, modelSaw: { '1': { text: 'x', length: 1, kind: 'search' } } })
}

const newFiles = (files: Map<string, string>) =>
  [...files.entries()].filter(([p]) => p.startsWith(`${NEW}/`)).map(([, text]) => JSON.parse(text) as { trace: { title: string }; modelSaw: Record<string, { text: string }> })

test('old traces join the empty history once, what the model read with them; the old files stay', async ($, on) => {
  const files = new Map([
    [`${OLD}/0.json`, saved('a', 1_000, 'first')],
    [`${OLD}/1.json`, saved('b', 2_000, 'second')],
    [`${OLD}/2.json`, '{ half-writ'],
    [`${OLD}/notes.txt`, 'not a trace'],
  ])
  world(on, files)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const copied = newFiles(files)
  expect(copied.map(f => f.trace.title).sort()).toEqual(['first', 'second'])
  expect(copied[0]?.modelSaw['1']?.text).toBe('x')
  expect(files.has(`${OLD}/0.json`)).toBe(true)
  // Another session start (a reload) does not bring them again.
  files.set(`${OLD}/3.json`, saved('c', 3_000, 'third'))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(newFiles(files).length).toBe(2)
})

test('nothing under the old name: nothing is written', async ($, on) => {
  const files = new Map<string, string>()
  world(on, files)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(newFiles(files)).toEqual([])
})
