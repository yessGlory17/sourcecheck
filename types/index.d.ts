// The mod's type contract: every value it keeps in `$.state`, and the data
// types those values are made of. Self-contained by rule: lib/ imports from here.

/** One search hit; `snippet` is the page text the search gave Claude, when the tool passed it on. */
export type SearchHit = { title: string; url: string; snippet?: string }

export type ItemStatus = 'pending' | 'ok' | 'error' | 'denied'

export type TraceItem = {
  id: string
  kind: 'search' | 'fetch'
  toolUseId?: string
  agentId?: string
  /** Short label of the subagent ("#2"), by the order it first appeared. */
  agentLabel?: string
  turnId?: string
  startedAt: number
  endedAt?: number
  status: ItemStatus
  query?: string
  results?: SearchHit[]
  /** Raw result text when the hits could not be parsed. */
  rawResult?: string
  url?: string
  /** The page's own <title>, once the panel has read it. */
  pageTitle?: string
  prompt?: string
  summary?: string
  httpCode?: number
  /** How long the text the model read was, and what it was (see ModelSaw). */
  modelChars?: number
  modelKind?: ModelSaw['kind']
  /** WebFetch's own record of the fetch: what it downloaded, how long it took, where it landed. */
  codeText?: string
  bytes?: number
  fetchMs?: number
  finalUrl?: string
  error?: string
}

export type Trace = {
  id: string
  sessionId: string
  startedAt: number
  endedAt?: number
  title: string
  items: TraceItem[]
  /** agentId -> "#n" */
  agents: Record<string, string>
}

/** One saved trace in the index `$.store` keeps. */
export type IndexEntry = {
  id: string
  sessionId: string
  title: string
  startedAt: number
  endedAt?: number
  searches: number
  fetches: number
  errors: number
  slot: number
}

/** A page opened in the pane by the person (a search hit, a link in a page), not by Claude. */
export type NavPage = {
  url: string
  title?: string
  /** The search row whose hit this is, for its snippet and its query. */
  searchId?: string
}

/** One step the back key returns to. */
export type NavStep = { screen: 'list' | 'detail' | 'page'; itemId?: string; page?: NavPage }

/** Which screen the pane shows; `source` says whether the list is the live trace or a saved one. */
export type Nav = {
  screen: 'list' | 'detail' | 'history' | 'page'
  source: 'live' | 'saved'
  itemId?: string
  page?: NavPage
  /** Where `b` goes, newest last. */
  back?: NavStep[]
  /** Where `f` goes after a `b`, newest last; any new step clears it. */
  forward?: NavStep[]
  /** The open tabs (pages and rows visited), oldest first; the tree is always the first tab. */
  tabs?: NavStep[]
}

/** Session-only bookkeeping of the live trace. */
export type Live = {
  /** The main loop is in a turn. */
  isRunning: boolean
  /** agentId (or "main") -> the turn it is in. */
  turns: Record<string, string>
  hasAutoOpened: boolean
  hasToasted: boolean
  /** Live follow: the pane shows the page Claude is reading now. */
  isFollowing: boolean
  /** How this terminal draws pictures: cells, or real pixels (kitty, Ghostty, iTerm2). */
  imageMode?: 'blocks' | 'pixels'
  /** Pictures shown, through the wsrv.nl proxy: the person turned them on with /sourcecheck-images (off by default). */
  imagesOn?: boolean
  /** The first tab the strip draws, when they do not all fit. */
  tabStart?: number
  /** The tab that was active when the person scrolled the strip: until another is, the strip stays put. */
  tabScrolledAt?: string
  /** The ⋯ menu of the tab strip is open. */
  isTabMenuOpen?: boolean
  /** The row whose model text is shown whole (else its start). */
  expandedText?: string
}

export type ReaderSentence = { text: string; isHit: boolean }
export type ReaderParagraph = {
  kind: 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'pre' | 'img'
  sentences: ReaderSentence[]
  /** An image's absolute source (its alt is the one sentence). */
  src?: string
  /** The block as Markdown (inline marks, links); absent for code. */
  md?: string
  isRow?: boolean
  isHeaderRow?: boolean
  lang?: string
  depth?: number
  isQuote?: boolean
}

/**
 * What the model read from one call, word for word: the tool result's text as
 * Claude Code handed it to the model. `page`: the page's own text (WebFetch
 * marked it so); `extract`: what WebFetch drew from the page; `search`: the
 * search's result; `error`: the error or refusal the model read instead.
 */
export type ModelSaw = { text: string; length: number; kind: 'page' | 'extract' | 'search' | 'error' }

/**
 * What a pixel-drawing terminal draws, handed to its Image as bytes (no file,
 * no shell): a PNG as downloaded, or RGBA pixels. `base64` lives in the
 * module's memory for a page's pictures and is left out of state.
 */
export type ImagePixels = { format: 'png' | 'rgba'; width: number; height: number; base64?: string }

/** One picture of the page shown: a small RGB picture (base64, width*height*3 bytes), or why not. */
export type ImageDoc = {
  status: 'loading' | 'ok' | 'error' | 'skipped'
  width?: number
  height?: number
  rgb?: string
  error?: string
  /** On a pixel-drawing terminal: what it draws (its bytes in memory, not in state). */
  pixels?: ImagePixels
}

/** The pictures of the page the pane shows, by source URL. */
export type PageImages = { key: string; items: Record<string, ImageDoc> }

/** The reader-mode page of the fetch row the detail shows. */
export type ReaderDoc = {
  itemId: string
  url: string
  /** `held`: the pane does not open this page (its WebFetch is still waiting, was refused, or never reached a server); `error` says why. */
  status: 'loading' | 'ok' | 'empty' | 'error' | 'held'
  /** Where the text is from: Claude Code's record (what Claude read), or the page as the pane fetched it. */
  origin?: 'record' | 'pane'
  title?: string
  error?: string
  paragraphs: ReaderParagraph[]
  hits: number
  isCut: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'sourcecheck': {
      trace: Shaped<Trace>
      viewed: Shaped<Trace | null>
      nav: Shaped<Nav>
      live: Shaped<Live>
      reader: Shaped<ReaderDoc | null>
      images: Shaped<PageImages | null>
      /** Rows the content under the fixed chrome is scrolled by. */
      scroll: number
      /** What the model read from one call, by "<trace id>:<row id>": each its own value, read only where shown. */
      modelSawItem: StateFamily<ModelSaw | null>
      history: Shaped<IndexEntry[]>
      /** Epoch ms, bumped every second while something runs, for the elapsed clock. */
      tick: number
    }
  }
}
