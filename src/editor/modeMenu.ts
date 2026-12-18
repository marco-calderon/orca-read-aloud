import type { ReadingMode } from './items.ts'

/** The reading modes in the order of the setting in orca-plugin.json. */
export const MODES: readonly ReadingMode[] = ['normal', 'spoken', 'summary']

/** Label and one-line hint of each mode: the enum label and sentence of the mode setting. */
export const MODE_INFO: Record<ReadingMode, { label: string; hint: string }> = {
  normal: { label: 'Normal', hint: 'Normal reads the text as written.' },
  spoken: {
    label: 'Spoken',
    hint: 'Spoken has a language model rewrite each block so it sounds natural, then highlights the block.'
  },
  summary: {
    label: 'Summary',
    hint: 'Summary reads a summary of each long paragraph and highlights the paragraph.'
  }
}

/** The open state of a listbox and its active (keyboard) option; -1 when closed. */
export type MenuState = { open: boolean; active: number }

export type MenuStep = {
  state: MenuState
  /** True when the key belongs to the menu: the caller prevents its default action. */
  handled: boolean
  /** The option the key chose. */
  select?: number
}

const CLOSED: MenuState = { open: false, active: -1 }
const OPEN_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', ' '])

/**
 * The next menu state after `key`. `selected` is the option in use and `count` the number of
 * options. `labels` give the first letter of each option for a jump. An open menu handles each
 * key except Tab, so no key goes on to the player.
 */
export function menuKey(
  state: MenuState,
  key: string,
  selected: number,
  count: number,
  labels: readonly string[] = []
): MenuStep {
  if (!state.open) {
    if (!OPEN_KEYS.has(key)) return { state, handled: false }
    return { state: { open: true, active: Math.max(0, selected) }, handled: true }
  }
  const move = (active: number): MenuStep => ({ state: { open: true, active }, handled: true })
  switch (key) {
    case 'ArrowDown':
      return move((state.active + 1) % count)
    case 'ArrowUp':
      return move((state.active - 1 + count) % count)
    case 'Home':
      return move(0)
    case 'End':
      return move(count - 1)
    case 'Enter':
    case ' ':
      return { state: CLOSED, handled: true, select: state.active }
    case 'Escape':
      return { state: CLOSED, handled: true }
    case 'Tab':
      return { state: CLOSED, handled: false }
  }
  if (key.length === 1) {
    const letter = key.toLowerCase()
    for (let i = 1; i <= count; i += 1) {
      const next = (state.active + i) % count
      if (labels[next]?.toLowerCase().startsWith(letter)) return move(next)
    }
  }
  return { state, handled: true }
}
