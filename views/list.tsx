// The tree: a colored header with progress, then per loop the searches with
// the pages opened from them (why opened, what was learned) and the hits
// skipped as dim leaves; a key-hint footer.

import type { Elements } from 'claude-code'
import { countsOf, formatDuration, type Trace, type TraceItem } from '../lib/trace'
import { buildTree, firstLine, type FetchEntry, type SearchEntry } from '../lib/tree'
import { domainOf } from '../lib/urls'
import { fetchedGist } from '../lib/page-text'
import type { ChromeProps } from './chrome'
import { plural } from '../lib/text'

export type Els = Elements[keyof Elements]

export type ListProps = {
  els: Els
  chrome: ChromeProps
  trace: Trace
  cols: number
  now: number
  isRunning: boolean
  isSaved: boolean
  isFollowing: boolean
  onOpen: (id: string) => void
  /** Opens a search hit in the pane (a page Claude saw in the search but did not open). */
  onOpenHit: (searchId: string, index: number) => void
  onHistory: () => void
  onBack: () => void
  /** Pages read, for the bibliography button. */
  sourceCount?: number
  onBibliography?: () => void
  onToggleFollow: () => void
}

export const C = {
  search: 'suggestion',
  agent: 'merged',
  tree: 'subtle',
  ok: 'success',
  pending: 'warning',
  error: 'error',
  star: 'warning',
  follow: 'claude',
} as const

const secs = (item: TraceItem): string =>
  item.endedAt !== undefined ? `${((item.endedAt - item.startedAt) / 1000).toFixed(1)}s` : ''

export function headerText(trace: Trace, now: number, isRunning: boolean): string {
  const c = countsOf(trace)
  const first = trace.items[0]?.startedAt ?? trace.startedAt
  const lastEnd = Math.max(first, ...trace.items.map(i => i.endedAt ?? i.startedAt))
  const busy = isRunning || c.pending > 0
  const elapsed = formatDuration((busy ? now : lastEnd) - first)
  return `${busy ? '● running' : '○ done'} · ${plural(c.searches, 'search', 'searches')} · ${plural(c.fetches, 'page')} · ${plural(c.errors, 'error')} · ${elapsed}`
}

function statusOf(item: TraceItem): { text: string; color: string } {
  if (item.status === 'pending') return { text: item.kind === 'search' ? '⏳ searching…' : '⏳ reading…', color: C.pending }
  if (item.status === 'denied') return { text: '✗ denied', color: C.error }
  if (item.status === 'error') {
    return { text: `✗ ${item.httpCode && item.httpCode >= 400 ? `HTTP ${item.httpCode}` : item.kind === 'search' ? 'error' : 'unreachable'}`, color: C.error }
  }
  return { text: item.kind === 'search' ? '✓' : `✓ ${secs(item)}`, color: C.ok }
}

export function ListView(p: ListProps) {
  const { Box, Text, Button } = p.els
  const { trace, cols } = p
  const counts = countsOf(trace)
  const busy = (p.isRunning && !p.isSaved) || counts.pending > 0
  const groups = buildTree(trace)
  const first = trace.items[0]?.startedAt ?? trace.startedAt
  const lastEnd = Math.max(first, ...trace.items.map(i => i.endedAt ?? i.startedAt))
  const elapsed = formatDuration((busy ? p.now : lastEnd) - first)

  const badge = p.isSaved ? (
    <Text backgroundColor="permission" color="inverseText" weight="bold">{' 📁 SAVED '}</Text>
  ) : busy ? (
    <Text backgroundColor="success" color="inverseText" weight="bold">{' ● LIVE '}</Text>
  ) : (
    <Text backgroundColor="subtle" color="inverseText" weight="bold">{' ✓ DONE '}</Text>
  )

  // One pressable line: glyph prefix, then the row's own parts.
  // One pressable line: glyph prefix, then the row's own parts.
  const rowButton = (item: TraceItem, prefix: string, body: unknown) => (
    <Button key={`row:${item.id}`} plain onPress={() => p.onOpen(item.id)}>
      <Text wrap="truncate-end">
        <Text color={C.tree}>{prefix}</Text>
        {body as never}
      </Text>
    </Button>
  )

  const fetchLines = (entry: FetchEntry, prefix: string, cont: string) => {
    const { item } = entry
    const st = statusOf(item)
    // A record holding the page's own text says so; a summary shows its first sentence.
    const learned = fetchedGist(item.summary) ?? firstLine(item.summary)
    const out = [
      rowButton(
        item,
        prefix,
        <Text>
          {'📄 '}
          <Text weight="bold">{entry.title}</Text>
          <Text dimColor>{`  ${item.url ? domainOf(item.url) : ''}  `}</Text>
          <Text color={st.color}>{st.text}</Text>
        </Text>,
      ),
    ]
    if (item.prompt) {
      out.push(
        <Text wrap="truncate-end">
          <Text color={C.tree}>{`${cont}   `}</Text>
          <Text color={C.search}>{'? '}</Text>
          <Text dimColor italic>{firstLine(item.prompt, 200)}</Text>
        </Text>,
      )
    }
    if (learned) {
      out.push(
        <Text wrap="truncate-end">
          <Text color={C.tree}>{`${cont}   `}</Text>
          <Text color={C.ok}>{'✎ '}</Text>
          {learned}
        </Text>,
      )
    } else if (item.error && item.status !== 'pending') {
      out.push(
        <Text wrap="truncate-end">
          <Text color={C.tree}>{`${cont}   `}</Text>
          <Text color={C.error}>{firstLine(item.error, 200)}</Text>
        </Text>,
      )
    }
    return out
  }

  const searchLines = (entry: SearchEntry, base: string) => {
    const { item } = entry
    const st = statusOf(item)
    const total = item.results?.length
    // "opened": the hits a WebFetch of this loop read afterwards (a recorded call, nothing guessed).
    const meta =
      item.status === 'ok' && total !== undefined
        ? `${plural(total, 'result')}${entry.opened ? ` · ${entry.opened} opened` : ''}`
        : item.status === 'ok'
          ? ''
          : st.text
    const out = [
      rowButton(
        item,
        base,
        <Text>
          <Text color={C.search}>{'🔍 '}</Text>
          <Text color={C.search} weight="bold">{item.query ?? ''}</Text>
          <Text color={item.status === 'ok' ? undefined : st.color} dimColor={item.status === 'ok'}>{`   ${meta}`}</Text>
        </Text>,
      ),
    ]
    entry.children.forEach((child, i) => {
      const isLast = i === entry.children.length - 1
      const prefix = `${base}${isLast ? '└─ ' : '├─ '}`
      const cont = `${base}${isLast ? '   ' : '│  '}`
      if (child.type === 'fetch') out.push(...fetchLines(child, prefix, cont))
      else if (child.type === 'hit') {
        out.push(
          <Button key={`hit:${item.id}:${child.index}`} plain dimColor onPress={() => p.onOpenHit(item.id, child.index)}>
            <Text wrap="truncate-end">
              <Text color={C.tree}>{prefix}</Text>
              {`· ${child.hit.title}  `}
              <Text dimColor>{domainOf(child.hit.url)}</Text>
            </Text>
          </Button>,
        )
      } else {
        out.push(
          <Text wrap="truncate-end" dimColor>
            <Text color={C.tree}>{prefix}</Text>
            {`· +${child.count} more`}
          </Text>,
        )
      }
    })
    return out
  }

  return (
    <Box flexDirection="column" width={cols}>
      <Text wrap="truncate-end">
        {badge}
        {'  '}
        <Text color={C.search}>{`🔍 ${counts.searches}`}</Text>
        {'  '}
        <Text>{`📄 ${counts.fetches}`}</Text>
        {counts.errors ? <Text color={C.error}>{`  ✗ ${counts.errors}`}</Text> : ''}
        <Text dimColor>{`  ⏱ ${elapsed}`}</Text>
        {!p.isSaved && p.isFollowing ? <Text color={C.follow}>{'  ◉ following'}</Text> : ''}
      </Text>
      {p.isSaved && trace.title ? (
        <Text wrap="truncate-end" weight="bold">
          {trace.title}
        </Text>
      ) : null}
      <Text color={C.tree} wrap="truncate-end">
        {'─'.repeat(Math.max(1, cols))}
      </Text>
      {trace.items.length === 0 ? (
        <Text dimColor wrap="wrap">
          No web searches or page reads yet. When Claude uses WebSearch or WebFetch, a tree grows here.
        </Text>
      ) : null}
      {groups.map(group => {
        const base = group.agentId ? '   ' : ''
        const lines = group.entries.flatMap(entry =>
          entry.type === 'search' ? searchLines(entry, base) : fetchLines(entry, base, base),
        )
        return (
          <Box flexDirection="column" marginTop={group.agentId ? 1 : 0}>
            {group.agentId ? (
              <Text color={C.agent} weight="bold" wrap="truncate-end">
                {`🤖 subagent ${group.label ?? ''}`}
              </Text>
            ) : null}
            {lines as never}
          </Box>
        )
      })}
      <Box flexDirection="row" gap={2} marginTop={1}>
        {!p.isSaved ? (
          <Button key="history" plain dimColor onPress={p.onHistory}>
            Past trails
          </Button>
        ) : null}
        {p.onBibliography && (p.sourceCount ?? 0) > 0 ? (
          <Button key="bibliography" plain dimColor onPress={p.onBibliography}>
            {`⇩ Bibliography (${p.sourceCount})`}
          </Button>
        ) : null}
      </Box>
      <Text dimColor wrap="truncate-end">
        Click a row, or press ctrl+x tab to focus the pane, Tab to move, Enter to open
      </Text>
    </Box>
  )
}
