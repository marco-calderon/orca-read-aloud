import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  cueBox,
  isFindShortcut,
  keepMatch,
  matchStatus,
  nextPhase,
  stepMatch,
  type BarPhase
} from './find.ts'
import { FindMarks } from './findMarks.ts'

export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Puts `range` in the middle of `scroller`, as Orca's preview does for the current match. True when
 * the view glides there (a smooth scroll that ends with `scrollend`).
 */
function centerRange(scroller: HTMLElement, range: Range, smooth: boolean): boolean {
  const view = scroller.getBoundingClientRect()
  const rect = range.getBoundingClientRect()
  if (rect.height === 0 && rect.width === 0) return false
  const middle = rect.top + rect.height / 2 - view.top
  const max = scroller.scrollHeight - scroller.clientHeight
  const top = Math.min(max, Math.max(0, scroller.scrollTop + middle - view.height / 2))
  const distance = Math.abs(top - scroller.scrollTop)
  if (distance < 1) return false
  // A far jump would glide for a second: it jumps, and the ring shows where it lands.
  const glide = smooth && distance <= scroller.clientHeight * 1.5
  scroller.scrollTo({ top, behavior: glide ? 'smooth' : 'instant' })
  return glide
}

/** Runs `run` when the smooth scroll of `scroller` ends, or now when it does not move. */
function afterScroll(scroller: HTMLElement, moving: boolean, run: () => void): () => void {
  if (!moving) {
    run()
    return () => undefined
  }
  const stop = () => {
    scroller.removeEventListener('scrollend', go)
    clearTimeout(timer)
  }
  const go = () => {
    stop()
    run()
  }
  scroller.addEventListener('scrollend', go)
  const timer = setTimeout(go, 1000)
  return stop
}

/** Steps closer than this (a held Enter) jump with no glide and no ring. */
const RAPID_STEP_MS = 250

/**
 * Flashes a ring on the match, so the eye finds it after a step. `::highlight()` cannot
 * animate, so the ring is a short-lived element in the scroller, outside the document body:
 * the search does not see it. It scrolls with the content, so a smooth scroll carries it.
 */
function flashMatch(
  scroller: HTMLElement,
  range: Range,
  previous: Animation | null
): Animation | null {
  previous?.cancel()
  const rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const view = scroller.getBoundingClientRect()
  const box = cueBox(rect, view, { top: scroller.scrollTop, left: scroller.scrollLeft })
  const ring = document.createElement('div')
  ring.className = 'ra-find-cue'
  ring.setAttribute('aria-hidden', 'true')
  Object.assign(ring.style, {
    top: `${box.top}px`,
    left: `${box.left}px`,
    width: `${box.width}px`,
    height: `${box.height}px`
  })
  scroller.append(ring)
  // Reduced motion: the same fade, without the ring closing in on the match.
  const from = reducedMotion() ? 'none' : 'scale(1.35)'
  const animation = ring.animate(
    [
      { opacity: 0, transform: from },
      { opacity: 1, transform: 'none', offset: 0.4 },
      { opacity: 0, transform: 'none' }
    ],
    {
      duration: 400,
      // The --ra-ease-out curve of styles.css, the one of the gutter play button.
      easing: getComputedStyle(scroller).getPropertyValue('--ra-ease-out').trim() || 'ease-out'
    }
  )
  const remove = () => ring.remove()
  animation.addEventListener('finish', remove)
  animation.addEventListener('cancel', remove)
  return animation
}

export type Find = {
  /** Shown: open, or closing until the exit animation ends. */
  phase: BarPhase
  open: boolean
  query: string
  count: number
  active: number
  inputRef: RefObject<HTMLInputElement | null>
  setQuery(query: string): void
  /** Opens the bar and focuses the input; when it is open, selects the input text. */
  show(): void
  close(): void
  /** The exit animation ended: the bar leaves the page. */
  exited(): void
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
  const [phase, setPhase] = useState<BarPhase>('hidden')
  const open = phase === 'open'
  const [query, setQueryState] = useState('')
  const [count, setCount] = useState(0)
  const [active, setActive] = useState(-1)
  const [domTick, setDomTick] = useState(0)
  // A new query or a step asks for a scroll to the current match; the count makes a render.
  const [scrollAsk, setScrollAsk] = useState(0)
  const scrollPending = useRef<'instant' | 'step' | 'rapid' | null>(null)
  const lastStep = useRef(0)
  const cue = useRef<Animation | null>(null)
  const waitScroll = useRef<() => void>(() => undefined)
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
      // A step glides to the match and flashes it; typing a query jumps, as each key moves it.
      const rapid = scrollPending.current === 'rapid'
      const step = scrollPending.current === 'step'
      scrollPending.current = null
      const el = scroller.current
      const smooth = step && !reducedMotion()
      const moving = centerRange(el, range, smooth)
      // The ring shows where the scroll stops, so the eye sees it close in on the match.
      waitScroll.current()
      if (rapid) cue.current?.cancel()
      if (step) {
        waitScroll.current = afterScroll(el, moving, () => {
          cue.current = flashMatch(el, range, cue.current)
        })
      }
    }
  }, [scroller, open, query, active, count, domTick, revision, scrollAsk])

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [open])

  useEffect(
    () => () => {
      waitScroll.current()
      cue.current?.cancel()
    },
    []
  )

  // Stable, for the exit timer of the bar.
  const exited = useCallback(() => setPhase((p) => nextPhase(p, 'exited')), [])
  // The bar left the page: the next open starts empty, as in Orca.
  useEffect(() => {
    if (phase !== 'hidden') return
    setQueryState('')
    setActive(-1)
  }, [phase])

  return {
    phase,
    open,
    query,
    count,
    active,
    inputRef,
    setQuery: (next) => {
      setQueryState(next)
      scrollPending.current = 'instant'
      setScrollAsk((n) => n + 1)
      if (next) onNavigate.current()
    },
    show: () => {
      if (!open) return setPhase((p) => nextPhase(p, 'show'))
      inputRef.current?.focus()
      inputRef.current?.select()
    },
    close: () => {
      // The highlights go now; the query stays in the input while the bar fades out.
      setPhase((p) => nextPhase(p, 'close'))
      scrollPending.current = null
      waitScroll.current()
      cue.current?.cancel()
    },
    exited,
    move: (delta) => {
      if (ranges.current.length === 0) return
      setActive((a) => stepMatch(a, ranges.current.length, delta))
      const now = performance.now()
      scrollPending.current = now - lastStep.current < RAPID_STEP_MS ? 'rapid' : 'step'
      lastStep.current = now
      setScrollAsk((n) => n + 1)
      onNavigate.current()
    },
    currentRange: () => ranges.current[active] ?? null
  }
}

/** The exit transition of the bar, in styles.css (.ra-find[data-state='closing']). */
const EXIT_MS = 120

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
  const status = matchStatus(find.query, find.count, find.active)
  // While the bar fades out, it keeps the status it had when it closed.
  const shown = useRef(status)
  if (find.open) shown.current = status
  const closing = find.phase === 'closing'
  // The exit ends on the bar's transitionend; the timer is for a frame that never paints.
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(find.exited, EXIT_MS + 100)
    return () => clearTimeout(timer)
  }, [closing, find.exited])
  if (find.phase === 'hidden') return null
  const none = find.count === 0
  const close = () => {
    find.close()
    onClosed()
  }
  return (
    <div
      className="ra-find"
      data-state={find.phase}
      role="search"
      inert={closing}
      onTransitionEnd={(e) => {
        if (closing && e.target === e.currentTarget && e.propertyName === 'opacity') find.exited()
      }}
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
      <div
        className="ra-find-status"
        role="status"
        data-empty={shown.current === 'No results' || undefined}
      >
        {/* A new key on each value replays its short fade-in. */}
        <span key={shown.current}>{shown.current}</span>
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
