import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ReadingMode } from './items.ts'
import { MODE_INFO, MODES, menuKey, type MenuState } from './modeMenu.ts'

const CLOSED: MenuState = { open: false, active: -1 }
const LABELS = MODES.map((m) => MODE_INFO[m].label)
/** Longer than the exit transition: it unmounts the list if no transitionend comes. */
const EXIT_FALLBACK_MS = 200

/**
 * The reading mode picker of the toolbar: a button that opens a listbox. The list stays mounted
 * until its exit transition ends. The keys of an open list stay in the list, so the player
 * shortcuts (Space, Esc, the arrows, F, Cmd+F) do not run while it has focus.
 */
export function ModeDropdown(props: { mode: ReadingMode; onChange(mode: ReadingMode): void }) {
  const { mode, onChange } = props
  const [menu, setMenu] = useState<MenuState>(CLOSED)
  const [mounted, setMounted] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const selected = MODES.indexOf(mode)

  const open = () => {
    setMenu({ open: true, active: Math.max(0, selected) })
    setMounted(true)
  }
  const close = (refocus: boolean) => {
    setMenu(CLOSED)
    if (refocus) trigger.current?.focus()
  }
  const choose = (index: number) => {
    const next = MODES[index]
    if (next && next !== mode) onChange(next)
    close(true)
  }

  useLayoutEffect(() => {
    if (menu.open) list.current?.focus({ preventScroll: true })
  }, [menu.open])

  // The exit: the list stays until its fade ends.
  useEffect(() => {
    if (menu.open || !mounted) return
    const el = list.current
    const done = () => setMounted(false)
    const onEnd = (e: TransitionEvent) => {
      if (e.target === el && e.propertyName === 'opacity') done()
    }
    el?.addEventListener('transitionend', onEnd)
    const timer = setTimeout(done, EXIT_FALLBACK_MS)
    return () => {
      clearTimeout(timer)
      el?.removeEventListener('transitionend', onEnd)
    }
  }, [menu.open, mounted])

  // A press outside closes the list and leaves the focus where the press puts it.
  useEffect(() => {
    if (!menu.open) return
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [menu.open])

  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const step = menuKey(menu, e.key, selected, MODES.length, LABELS)
    if (!step.handled) return
    e.preventDefault()
    e.stopPropagation()
    if (step.state.open) {
      setMenu(step.state)
      setMounted(true)
    } else close(true)
  }

  const onListKey = (e: KeyboardEvent) => {
    // No key goes on to the view: Cmd+F and the player keys wait until the list closes.
    e.stopPropagation()
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const step = menuKey(menu, e.key, selected, MODES.length, LABELS)
    if (step.handled) e.preventDefault()
    if (step.select !== undefined) choose(step.select)
    else if (!step.state.open) close(e.key !== 'Tab')
    else setMenu(step.state)
  }

  const listId = `${id}-list`
  const optionId = (index: number) => `${id}-opt-${index}`
  return (
    <div ref={root} className="ra-mode">
      <button
        ref={trigger}
        type="button"
        className="ra-mode-trigger"
        title="Reading mode"
        aria-label={`Reading mode: ${MODE_INFO[mode].label}`}
        aria-haspopup="listbox"
        aria-expanded={menu.open}
        aria-controls={mounted ? listId : undefined}
        data-open={menu.open}
        onKeyDown={onTriggerKey}
        onClick={(e) => {
          // A keyboard click (detail 0) is already handled by onTriggerKey.
          if (e.detail === 0) return
          if (menu.open) close(true)
          else open()
        }}
      >
        <span>{MODE_INFO[mode].label}</span>
        <svg
          className="ra-mode-chevron"
          viewBox="0 0 24 24"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {mounted ? (
        <div
          ref={list}
          id={listId}
          className="ra-menu"
          role="listbox"
          aria-label="Reading mode"
          aria-activedescendant={menu.open ? optionId(menu.active) : undefined}
          tabIndex={-1}
          data-state={menu.open ? 'open' : 'closed'}
          onKeyDown={onListKey}
          onBlur={(e) => {
            if (menu.open && !root.current?.contains(e.relatedTarget as Node | null)) close(false)
          }}
        >
          <div className="ra-menu-label" aria-hidden="true">
            Reading mode
          </div>
          {MODES.map((m, index) => (
            <div
              key={m}
              id={optionId(index)}
              className="ra-option"
              role="option"
              aria-selected={m === mode}
              data-active={menu.open && menu.active === index}
              onPointerMove={() => {
                if (menu.open && menu.active !== index) setMenu({ open: true, active: index })
              }}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => menu.open && choose(index)}
            >
              <svg
                className="ra-option-check"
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
                <path d="M20 6 9 17l-5-5" />
              </svg>
              <span className="ra-option-label">{MODE_INFO[m].label}</span>
              <span className="ra-option-hint">{MODE_INFO[m].hint}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
