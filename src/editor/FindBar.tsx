import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { isFindShortcut, keepMatch, matchStatus, stepMatch } from './find.ts'
import { FindMarks } from './findMarks.ts'

export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/** Puts `range` in the middle of `scroller`, as Orca's preview does for the current match. */
function centerRange(scroller: HTMLElement, range: Range): void {
  const view = scroller.getBoundingClientRect()
  const rect = range.getBoundingClientRect()
  if (rect.height === 0 && rect.width === 0) return
  const middle = rect.top + rect.height / 2 - view.top
  scroller.scrollTo({ top: scroller.scrollTop + middle - view.height / 2, behavior: 'instant' })
}

export type Find = {
  open: boolean
  query: string
  count: number
  active: number
  inputRef: RefObject<HTMLInputElement | null>
  setQuery(query: string): void
  /** Opens the bar and focuses the input; when it is open, selects the input text. */
  show(): void
  close(): void
  move(delta: 1 | -1): void
  currentRange(): Range | null
}

/**
 * The find state for the document in `body`. The search runs again when `revision` changes (a new
 * document or reading mode) and when the rendered text changes (a diagram or code colors load).
 */
export function useFind(props: {
  body: RefObject<HTMLElement | null>
  scroller: RefObject<HTMLElement | null>
  revision: unknown
  onNavigate(): void
}): Find {
  const { body, scroller, revision } = props
  const [open, setOpen] = useState(false)
  const [query, setQueryState] = useState('')
  const [count, setCount] = useState(0)
  const [active, setActive] = useState(-1)
  const [domTick, setDomTick] = useState(0)
  // A new query or a step asks for a scroll to the current match; the count makes a render.
  const [scrollAsk, setScrollAsk] = useState(0)
  const scrollPending = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const ranges = useRef<Range[]>([])
  const marks = useRef<FindMarks | null>(null)
  const onNavigate = useRef(props.onNavigate)
  onNavigate.current = props.onNavigate

  useEffect(() => {
    marks.current = new FindMarks()
    return () => marks.current?.dispose()
  }, [])

  useLayoutEffect(() => {
    const root = body.current
    if (!root || !marks.current) return
    if (!open) {
      marks.current.clear()
      ranges.current = []
      setCount(0)
      return
    }
    ranges.current = marks.current.search(root, query)
    setCount(ranges.current.length)
    setActive((a) => keepMatch(a, ranges.current.length))
  }, [body, open, query, revision, domTick])

  // Diagrams and code colors change the text after the render: search again on the next frame.
  useEffect(() => {
    const root = body.current
    if (!open || !query || !root) return
    let frame = 0
    const observer = new MutationObserver((records) => {
      const real = records.some((r) => !(r.target as Element).closest?.('.ra-gutter'))
      if (!real || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        setDomTick((t) => t + 1)
      })
    })
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [body, open, query])

  useLayoutEffect(() => {
    marks.current?.setCurrent(ranges.current[active] ?? null)
    // Only a new query or a step scrolls; a search again keeps the view where the person put it.
    const range = ranges.current[active]
    if (scrollPending.current && range && scroller.current) {
      scrollPending.current = false
      centerRange(scroller.current, range)
    }
  }, [scroller, open, query, active, count, domTick, revision, scrollAsk])

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [open])

  return {
    open,
    query,
    count,
    active,
    inputRef,
    setQuery: (next) => {
      setQueryState(next)
      scrollPending.current = true
      setScrollAsk((n) => n + 1)
      if (next) onNavigate.current()
    },
    show: () => {
      if (!open) return setOpen(true)
      inputRef.current?.focus()
      inputRef.current?.select()
    },
    close: () => {
      setOpen(false)
      setQueryState('')
      setActive(-1)
      scrollPending.current = false
    },
    move: (delta) => {
      if (ranges.current.length === 0) return
      setActive((a) => stepMatch(a, ranges.current.length, delta))
      scrollPending.current = true
      setScrollAsk((n) => n + 1)
      onNavigate.current()
    },
    currentRange: () => ranges.current[active] ?? null
  }
}

const ICONS = {
  up: 'm18 15-6-6-6 6',
  down: 'm6 9 6 6 6-6',
  play: 'M7 4.5v15l12-7.5z',
  close: 'M18 6 6 18 M6 6l12 12'
}

function Button(props: { label: string; icon: string; disabled?: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      className="ra-find-button"
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <svg
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={props.icon} />
      </svg>
    </button>
  )
}

/**
 * The find bar at the top right of the document, like the one in Orca's markdown preview. Its keys
 * stay in the bar: Space, the arrows and Esc never reach the player shortcuts.
 */
export function FindBar(props: { find: Find; onPlay(): void; onClosed(): void }) {
  const { find, onPlay, onClosed } = props
  if (!find.open) return null
  const none = find.count === 0
  const close = () => {
    find.close()
    onClosed()
  }
  return (
    <div
      className="ra-find"
      role="search"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (isFindShortcut(e, IS_MAC)) {
          e.preventDefault()
          find.show()
        }
      }}
    >
      <div className="ra-find-field">
        <input
          ref={find.inputRef}
          className="ra-find-input"
          type="text"
          value={find.query}
          placeholder="Find in document"
          aria-label="Find in document"
          spellCheck={false}
          onChange={(e) => find.setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              find.move(e.shiftKey ? -1 : 1)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              close()
            }
          }}
        />
      </div>
      <div className="ra-find-status" role="status">
        {matchStatus(find.query, find.count, find.active)}
      </div>
      <Button
        label="Previous match"
        icon={ICONS.up}
        disabled={none}
        onClick={() => find.move(-1)}
      />
      <Button label="Next match" icon={ICONS.down} disabled={none} onClick={() => find.move(1)} />
      <Button label="Read from match" icon={ICONS.play} disabled={none} onClick={onPlay} />
      <div className="ra-find-divider" />
      <Button label="Close find" icon={ICONS.close} onClick={close} />
    </div>
  )
}
