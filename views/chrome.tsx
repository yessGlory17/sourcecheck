// The browser chrome on top of the pane: a tab strip (tall tabs, each one
// big pressable area with its icon, a ✕ the same height; ‹ › beside the
// tabs when they do not fit, ⋯ at the right for closing many), then the
// toolbar (← ↻ →, the address, ⧉ copy, ◉ follow). No hotkeys: the
// terminal prints a plain Button's hotkey as "x:" before its label.
//
// The pane scrolls its own content under it (`withFixedChrome`), so the
// chrome never moves.

import { C, type Els } from './list'
import { cellWidth, fitCells } from '../lib/measure'

export type Tab = {
  key: string
  /** An emoji or glyph (🌳 🔍 🌐): no site icon is fetched. */
  icon: string
  label: string
  isActive: boolean
  onPress: () => void
  /** Absent: the tab cannot close (the tree's). */
  onClose?: () => void
}

export type Address = {
  /** 🔒 https, ⚠ http, or a screen's own icon (🌳 the tree, 🔍 a search). */
  icon: string
  /** The bright part: a host, or a screen's name. */
  host: string
  /** The dim part: the path, or a subtitle. */
  rest: string
  /** The page's address, for the copy button (the pane opens nothing outside itself). */
  url?: string
}

export type TabMenu = {
  isOpen: boolean
  onToggle: () => void
  onCloseOthers: () => void
  onCloseRight: () => void
  onCloseLeft: () => void
  onCloseAll: () => void
}

export type ChromeProps = {
  els: Els
  cols: number
  tabs: Tab[]
  /** The first tab drawn, when they do not all fit. */
  tabStart: number
  /** Move the strip to show the active tab (false right after the person scrolled it). */
  followActive: boolean
  onTabScroll: (by: number) => void
  menu: TabMenu
  address: Address
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  onRefresh: () => void
  /** Copies the address shown to the clipboard. */
  onCopyAddress?: (url: string) => void
  isFollowing?: boolean
  onToggleFollow?: () => void
  surface?: string
}

/** A tab's height: three rows, one big target. */
const TAB_ROWS = 3

/** Rows the chrome takes: the tab strip, the toolbar's three (a framed row), the menu's one when open. */
export const chromeRows = (menu: Pick<TabMenu, 'isOpen'>): number => TAB_ROWS + 3 + (menu.isOpen ? 1 : 0)




/** Cells a tab takes: its icon, label and ✕, padded, and a separator. */
/** A tab's box: fixed, so its ✕ always stays inside it; the tree's is narrower. */
const TAB_WIDTH = 24
const PINNED_WIDTH = 11
/** The badge (an emoji) and the ✕: fixed cells, centred. */
const BADGE_CELLS = 3
const CLOSE_CELLS = 3
export const tabWidth = (t: Pick<Tab, 'label' | 'onClose'>): number => (t.onClose ? TAB_WIDTH : PINNED_WIDTH)

/**
 * Which tabs to draw: from `start`, as many as fit `room` cells, moved so the
 * active tab is among them unless the person just scrolled the strip.
 */
export function windowTabs(
  tabs: readonly Tab[],
  start: number,
  room: number,
  followActive = true,
): { shown: Tab[]; first: number; hasLeft: boolean; hasRight: boolean } {
  const fits = (from: number): number => {
    let used = 0
    let n = 0
    for (let i = from; i < tabs.length; i++) {
      used += tabWidth(tabs[i]!)
      if (used > room && n > 0) break
      n++
    }
    return n
  }
  let first = Math.max(0, Math.min(start, tabs.length - 1))
  const active = tabs.findIndex(t => t.isActive)
  if (active >= 0 && followActive) {
    if (active < first) first = active
    while (first < active && first + fits(first) <= active) first++
  }
  const n = fits(first)
  return { shown: tabs.slice(first, first + n), first, hasLeft: first > 0, hasRight: first + n < tabs.length }
}

/** The scrolling part of the strip as drawn `cols` wide: every tab but the pinned first. */
export function stripWindow(tabs: readonly Tab[], start: number, cols: number, followActive: boolean) {
  const pinned = tabs[0]
  // Room less the pinned tab, ‹ (3), › (3) and ⋯ (3).
  return windowTabs(tabs.slice(1), start, Math.max(TAB_WIDTH, cols - 9 - (pinned ? tabWidth(pinned) : 0)), followActive)
}

/** A label three rows tall, its words on the middle row: one pressable block. */
const tall = (text: string): string => {
  const pad = ' '.repeat([...text].length)
  return `${pad}\n${text}\n${pad}`
}


export function BrowserChrome(p: ChromeProps) {
  const { Box, Text, Button } = p.els
  const pinned = p.tabs[0]
  const win = stripWindow(p.tabs, p.tabStart, p.cols, p.followActive)
  const a = p.address
  const room = Math.max(8, p.cols - 30)
  const host = fitCells(a.host, Math.min(room, cellWidth(a.host))).trimEnd()
  const rest = fitCells(a.rest, Math.max(0, room - cellWidth(host))).trimEnd()

  /** The tab's icon: an emoji in fixed cells. */
  const badgeOf = (t: Tab) => <Text>{fitCells(t.icon, BADGE_CELLS)}</Text>

  /**
   * A tab: its frame drawn in box-drawing characters, so the whole tab (frame,
   * badge and title) is one pressable Button three rows tall; the ✕ is a second
   * one beside it. A Box border would not take the press.
   */
  const tab = (t: Tab) => {
    const width = tabWidth(t)
    const closeCells = t.onClose ? CLOSE_CELLS + 1 : 0
    const mainCells = width - closeCells
    // "│ " + badge + " " + title (+ " │" on a tab with no ✕).
    const labelCells = Math.max(2, mainCells - 2 - BADGE_CELLS - 1 - (t.onClose ? 0 : 2))
    const label = fitCells(t.label, labelCells)
    const edge = t.isActive ? 'claude' : 'subtle'
    const bar = '─'.repeat(Math.max(1, mainCells - (t.onClose ? 1 : 2)))
    return (
      <Box key={`box:${t.key}`} flexDirection="row" flexShrink={0} width={width} height={TAB_ROWS} overflow="hidden">
        <Box key={`hover:${t.key}`} hover={t.isActive ? undefined : { backgroundColor: 'inactive' }}>
          <Button key={t.key} plain onPress={t.onPress}>
            <Text color={edge}>
              {`╭${bar}${t.onClose ? '' : '╮'}\n│ `}
              {badgeOf(t)}
              {' '}
              {t.isActive ? (
                <Text weight="bold" color="text">
                  {label}
                </Text>
              ) : (
                <Text dimColor>{label}</Text>
              )}
              {`${t.onClose ? '' : ' │'}\n╰${bar}${t.onClose ? '' : '╯'}`}
            </Text>
          </Button>
        </Box>
        {t.onClose ? (
          <Box key={`closebox:${t.key}`} width={closeCells} flexShrink={0} hover={{ backgroundColor: 'inactive' }}>
            <Button key={`close:${t.key}`} plain onPress={t.onClose}>
              <Text color={edge}>
                {`${'─'.repeat(CLOSE_CELLS)}╮\n`}
                <Text dimColor={!t.isActive}>{' ✕ '}</Text>
                {`│\n${'─'.repeat(CLOSE_CELLS)}╯`}
              </Text>
            </Button>
          </Box>
        ) : null}
      </Box>
    )
  }

  // Every hover Box carries a key of its own: an unkeyed one takes the nearest keyed ancestor
  // (the whole chrome) as its scope, and then all of them light up together.

  /** A toolbar button: padded, lit under the pointer, dim when it would do nothing. */
  const tool = (key: string, glyph: string, isEnabled: boolean, onPress: () => void) => (
    <Box key={`tool:${key}`} hover={{ backgroundColor: 'inactive' }}>
      <Button key={key} plain dimColor={!isEnabled} onPress={onPress}>
        {` ${glyph} `}
      </Button>
    </Box>
  )

  return (
    <Box key="chrome" flexDirection="column" width={p.cols} backgroundColor="inverseText">
      <Box flexDirection="row" width={p.cols} height={TAB_ROWS}>
        {pinned ? tab(pinned) : null}
        {win.hasLeft ? (
          <Box key="hover:tabs-left" hover={{ backgroundColor: 'inactive' }}>
            <Button key="tabs-left" plain onPress={() => p.onTabScroll(-1)}>
              {tall(' ‹ ')}
            </Button>
          </Box>
        ) : null}
        {win.shown.map(t => tab(t))}
        <Box flexGrow={1} />
        {win.hasRight ? (
          <Box key="hover:tabs-right" hover={{ backgroundColor: 'inactive' }}>
            <Button key="tabs-right" plain onPress={() => p.onTabScroll(1)}>
              {tall(' › ')}
            </Button>
          </Box>
        ) : null}
        <Box key="hover:tabs-menu" hover={{ backgroundColor: 'inactive' }}>
          <Button key="tabs-menu" plain dimColor={!p.menu.isOpen} onPress={p.menu.onToggle}>
            {tall(' ⋯ ')}
          </Button>
        </Box>
      </Box>
      {p.menu.isOpen ? (
        <Box flexDirection="row" gap={2} paddingX={1}>
          <Text dimColor>Sekmeler:</Text>
          <Button key="tabs-close-others" plain onPress={p.menu.onCloseOthers}>
            Close others
          </Button>
          <Button key="tabs-close-right" plain onPress={p.menu.onCloseRight}>
            Close to the right
          </Button>
          <Button key="tabs-close-left" plain onPress={p.menu.onCloseLeft}>
            Close to the left
          </Button>
          <Button key="tabs-close-all" plain onPress={p.menu.onCloseAll}>
            Close all
          </Button>
        </Box>
      ) : null}
      <Box flexDirection="row" borderStyle="round" borderColor="subtle" paddingX={1} width={p.cols}>
        {tool('back', '←', p.canBack, p.onBack)}
        {tool('refresh', '↻', true, p.onRefresh)}
        {tool('forward', '→', p.canForward, p.onForward)}
        <Box flexGrow={1} flexShrink={1} paddingLeft={1}>
          <Text wrap="truncate-end">
            {`${a.icon} `}
            <Text weight="bold">{host}</Text>
            <Text dimColor>{rest}</Text>
          </Text>
        </Box>
        {a.url && p.onCopyAddress ? (
          <Box key="hover:copy-address" hover={{ backgroundColor: 'inactive' }}>
            <Button key="copy-address" plain dimColor onPress={() => p.onCopyAddress?.(a.url ?? '')}>
              {' ⧉ copy '}
            </Button>
          </Box>
        ) : null}
        {p.onToggleFollow ? (
          <Box key="hover:follow" hover={{ backgroundColor: 'inactive' }}>
            <Button key="follow" plain onPress={p.onToggleFollow}>
              <Text color={p.isFollowing ? C.follow : undefined} dimColor={!p.isFollowing}>
                {p.isFollowing ? ' ◉ follow ' : ' ○ follow '}
              </Text>
            </Button>
          </Box>
        ) : null}
      </Box>
    </Box>
  )
}

/** The address of a URL: 🔒 host, then the path (and query) dim. */
export function addressOf(url: string): Address {
  try {
    const u = new URL(url)
    const path = `${u.pathname === '/' ? '' : u.pathname}${u.search}`
    return { icon: u.protocol === 'https:' ? '🔒' : '⚠', host: u.hostname.replace(/^www\./, ''), rest: path, url }
  } catch {
    return { icon: '⚠', host: url, rest: '' }
  }
}

/**
 * The rows the engine's own window is pinned to: one above and one below the
 * drawing, so the person's wheel and scroll keys always have room to move it
 * and raise `ui.scroll`, which the mod turns into its own scrolling.
 */
export const SCROLL_PIN = 1

/** The content window's rows under the chrome. */
export const viewRows = (menu: Pick<TabMenu, 'isOpen'>, bodyRows: number): number => Math.max(3, bodyRows - chromeRows(menu))

/**
 * A fixed chrome over content the mod scrolls itself: a row of slack, the
 * chrome, a window that clips the content moved up by `scroll` rows, a row
 * of slack. The engine's window stays pinned at SCROLL_PIN, so nothing the
 * terminal scrolls ever moves the chrome.
 */
export function withFixedChrome(els: Els, chrome: ChromeProps, scroll: number, bodyRows: number, body: unknown) {
  const { Box } = els
  return (
    <Box flexDirection="column" width={chrome.cols}>
      <Box height={SCROLL_PIN} />
      {BrowserChrome(chrome)}
      <Box key="viewport" flexDirection="column" height={viewRows(chrome.menu, bodyRows)} overflow="hidden" width={chrome.cols}>
        <Box flexDirection="column" flexShrink={0} marginTop={-Math.max(0, scroll)} width={chrome.cols}>
          {body as never}
        </Box>
      </Box>
      <Box height={SCROLL_PIN} />
    </Box>
  )
}
