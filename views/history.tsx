// The list of saved traces.

import type { IndexEntry } from '../lib/storage'
import type { Els } from './list'

export type HistoryProps = {
  els: Els
  entries: IndexEntry[]
  cols: number
  currentId: string
  onPick: (entry: IndexEntry) => void
  onBack: () => void
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function formatDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function HistoryView(p: HistoryProps) {
  const { Box, Text, Button } = p.els
  return (
    <Box flexDirection="column" width={p.cols}>
      <Box flexDirection="row" gap={1}>
        <Button key="back" plain onPress={p.onBack}>
          ← Live trail
        </Button>
        <Text weight="bold" wrap="truncate-end">
          {`Past trails (${p.entries.length})`}
        </Text>
      </Box>
      <Text dimColor wrap="truncate-end">
        {'─'.repeat(Math.max(1, p.cols))}
      </Text>
      {p.entries.length === 0 ? <Text dimColor>No saved trails yet. A trail is saved at the end of each turn.</Text> : null}
      {p.entries.map(entry => (
        <Button key={`trace:${entry.id}`} plain onPress={() => p.onPick(entry)}>
          <Text wrap="truncate-end">
            <Text dimColor>{`${formatDate(entry.startedAt)}  `}</Text>
            {entry.title ? `"${entry.title}"` : '(untitled)'}
            <Text dimColor>{`  🔍 ${entry.searches} · 📄 ${entry.fetches}${entry.errors ? ` · ✗ ${entry.errors}` : ''}`}</Text>
            {entry.id === p.currentId ? <Text color="success">{'  (this session)'}</Text> : ''}
          </Text>
        </Button>
      ))}
    </Box>
  )
}
