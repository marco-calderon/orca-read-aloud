import type { ReactNode } from 'react'
import type { ReadingMode } from './items.ts'
import { ModeDropdown } from './ModeDropdown.tsx'
import type { PlayerState } from './player.ts'
import { TOC_ICON } from './TocPanel.tsx'

const ICONS = {
  prevBlock: 'M19 20 9 12l10-8v16Z M5 19V5',
  prevSentence: 'm15 18-6-6 6-6',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M7 4h3.5v16H7z M13.5 4H17v16h-3.5z',
  stop: 'M6 6h12v12H6z',
  nextSentence: 'm9 18 6-6-6-6',
  nextBlock: 'M5 4l10 8-10 8V4z M19 5v14',
  follow: 'M12 2v4 M12 18v4 M2 12h4 M18 12h4 M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z'
}

function Icon(props: { path: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={props.path} />
    </svg>
  )
}

function Tool(props: {
  label: string
  keys?: string
  icon: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  children?: ReactNode
}) {
  return (
    <button
      type="button"
      className="ra-tool"
      title={props.keys ? `${props.label} (${props.keys})` : props.label}
      aria-label={props.label}
      aria-keyshortcuts={props.keys}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon path={props.icon} />
      {props.children}
    </button>
  )
}

export type ToolbarActions = {
  toggle(): void
  stop(): void
  step(delta: number, unit: 'sentence' | 'block'): void
  follow(): void
  toggleToc(): void
}

export function Toolbar(props: {
  state: PlayerState
  empty: boolean
  following: boolean
  voiceLabel: string
  tocOpen: boolean
  mode: ReadingMode
  onMode(mode: ReadingMode): void
  actions: ToolbarActions
}) {
  const { state, empty, following, voiceLabel, tocOpen, mode, onMode, actions } = props
  const running = state.status === 'playing' || state.status === 'loading'
  const status =
    state.status === 'loading'
      ? 'Preparing voice…'
      : state.status === 'playing'
        ? 'Reading'
        : state.status === 'paused'
          ? 'Paused'
          : ''
  return (
    <div className="ra-toolbar" role="toolbar" aria-label="Read aloud">
      <Tool
        label="Table of Contents"
        icon={TOC_ICON}
        pressed={tocOpen}
        onClick={actions.toggleToc}
      />
      <span className="ra-toolbar-divider" aria-hidden="true" />
      <Tool
        label="Previous block"
        keys="ArrowUp"
        icon={ICONS.prevBlock}
        disabled={empty}
        onClick={() => actions.step(-1, 'block')}
      />
      <Tool
        label="Previous sentence"
        keys="ArrowLeft"
        icon={ICONS.prevSentence}
        disabled={empty}
        onClick={() => actions.step(-1, 'sentence')}
      />
      <Tool
        label={running ? 'Pause' : state.status === 'paused' ? 'Resume' : 'Play'}
        keys="Space"
        icon={running ? ICONS.pause : ICONS.play}
        disabled={empty}
        onClick={actions.toggle}
      />
      <Tool
        label="Stop"
        keys="Escape"
        icon={ICONS.stop}
        disabled={state.status === 'idle'}
        onClick={actions.stop}
      />
      <Tool
        label="Next sentence"
        keys="ArrowRight"
        icon={ICONS.nextSentence}
        disabled={empty}
        onClick={() => actions.step(1, 'sentence')}
      />
      <Tool
        label="Next block"
        keys="ArrowDown"
        icon={ICONS.nextBlock}
        disabled={empty}
        onClick={() => actions.step(1, 'block')}
      />
      <span className="ra-status" role="status">
        {status}
      </span>
      <span className="ra-spacer" />
      {!following && state.status !== 'idle' ? (
        <Tool label="Follow the voice" keys="F" icon={ICONS.follow} onClick={actions.follow}>
          <span>Follow</span>
        </Tool>
      ) : null}
      <ModeDropdown mode={mode} onChange={onMode} />
      <span className="ra-voice">{voiceLabel}</span>
    </div>
  )
}
