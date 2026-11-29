// How this terminal draws pictures: real pixels (kitty, Ghostty, iTerm2 3.5+,
// not inside tmux), else quadrant cells. SOURCECHECK_IMAGES=pixels|blocks wins.

import type { EngineInterface } from 'claude-code'

type $ = EngineInterface

/** How pictures are drawn: cells (quadrant blocks), or real pixels by the terminal. */
export type ImageMode = 'blocks' | 'pixels'

/** The environment variables that tell how a terminal draws pictures. */
export type TerminalEnv = {
  forced?: string
  tmux?: string
  term?: string
  program?: string
  programVersion?: string
  kittyWindow?: string
  ghosttyResources?: string
}

/** Pixels on kitty, Ghostty and iTerm2 3.5+ (not inside tmux); cells elsewhere; SOURCECHECK_IMAGES wins. */
export function chooseImageMode(env: TerminalEnv): ImageMode {
  if (env.forced === 'pixels' || env.forced === 'blocks') return env.forced
  // Inside tmux the picture needs passthrough settings we cannot see: cells are the safe way.
  if (env.tmux) return 'blocks'
  const term = env.term ?? ''
  const program = (env.program ?? '').toLowerCase()
  if (term.includes('kitty') || env.kittyWindow) return 'pixels'
  if (program === 'ghostty' || term.includes('ghostty') || env.ghosttyResources) return 'pixels'
  if (program === 'iterm.app') {
    const [major = 0, minor = 0] = (env.programVersion ?? '').split('.').map(Number)
    if (major > 3 || (major === 3 && minor >= 5)) return 'pixels'
  }
  return 'blocks'
}

/** Which way this terminal draws pictures, from its environment. */
export async function detectImageMode($: $): Promise<ImageMode> {
  return chooseImageMode({
    forced: await $.env.get('SOURCECHECK_IMAGES'),
    tmux: await $.env.get('TMUX'),
    term: await $.env.get('TERM'),
    program: await $.env.get('TERM_PROGRAM'),
    programVersion: await $.env.get('TERM_PROGRAM_VERSION'),
    kittyWindow: await $.env.get('KITTY_WINDOW_ID'),
    ghosttyResources: await $.env.get('GHOSTTY_RESOURCES_DIR'),
  })
}
