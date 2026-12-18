import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  activeHeading,
  collapseToLevel,
  hasNesting,
  keepCollapsed,
  toggleCollapsed,
  tocRows,
  type TocEntry
} from './toc.ts'

export const TOC_ICON = 'M21 12h-8 M21 6H8 M21 18h-8 M3 6v4c0 1.1.9 2 2 2h3 M3 10v6c0 1.1.9 2 2 2h3'
const CLOSE_ICON = 'M18 6 6 18 M6 6l12 12'
const CHEVRON_ICON = 'm9 18 6-6-6-6'
const LEVELS = [1, 2, 3, 4, 5]
/** Orca's preview: 12px at the left of a top row, 12px more for each nesting level. */
const INDENT = 12
/** The longest close transition, so the panel unmounts even without a transitionend. */
const CLOSE_MS = 220

function Icon(props: { path: string; size: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={props.size}
      height={props.size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={props.className}
    >
      <path d={props.path} />
    </svg>
  )
}

/**
 * The table of contents at the left of the document, like the panel of Orca's markdown preview:
 * h1 to h5 as a tree, collapse by entry or by level, click to go to a heading. Read Aloud adds
 * the active entry (the section in view, or the section the voice reads) and a play button.
 */
export function TocPanel(props: {
  open: boolean
  toc: TocEntry[]
  /** The block id of the heading of the current section, or -1. */
  active: number
  playable: Set<number>
  onNavigate: (block: number) => void
  onPlay: (block: number) => void
  onClose: () => void
}) {
  const { open, toc, active, playable, onNavigate, onPlay, onClose } = props
  const [mounted, setMounted] = useState(open)
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set())
  const [shownToc, setShownToc] = useState(toc)
  const list = useRef<HTMLDivElement>(null)

  if (open && !mounted) setMounted(true)
  // After an edit, a collapsed entry that lost its children is no longer collapsed.
  if (shownToc !== toc) {
    setShownToc(toc)
    setCollapsed((c) => keepCollapsed(c, toc))
  }

  useEffect(() => {
    if (open || !mounted) return
    const timer = setTimeout(() => setMounted(false), CLOSE_MS)
    return () => clearTimeout(timer)
  }, [open, mounted])

  const marked = activeHeading(toc, collapsed, active)

  // Keeps the active row in the list's view, without scrolling anything else.
  useLayoutEffect(() => {
    const box = list.current
    const row = box?.querySelector<HTMLElement>(`[data-toc="${marked}"]`)
    if (!box || !row) return
    const top = row.offsetTop
    const bottom = top + row.offsetHeight
    if (top < box.scrollTop) box.scrollTop = top - 8
    else if (bottom > box.scrollTop + box.clientHeight)
      box.scrollTop = bottom - box.clientHeight + 8
  }, [marked, mounted])

  if (!mounted) return null
  const rows = tocRows(toc, collapsed)
  const reserve = hasNesting(toc)

  return (
    <aside className="ra-toc" data-state={open ? 'open' : 'closed'} aria-label="Table of contents">
      <div className="ra-toc-header">
        <Icon path={TOC_ICON} size={14} className="ra-toc-header-icon" />
        <span>Table of Contents</span>
        <div className="ra-toc-actions">
          <div className="ra-toc-levels" role="group" aria-label="Collapse by level">
            {LEVELS.map((level) => (
              <button
                key={level}
                type="button"
                className="ra-toc-level"
                title={level === 5 ? 'Expand all' : `Collapse to H${level}`}
                aria-label={
                  level === 5 ? 'Expand all heading levels' : `Collapse to heading level ${level}`
                }
                onClick={() => setCollapsed(collapseToLevel(toc, level))}
              >
                H{level}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="ra-toc-icon-button"
            title="Close table of contents"
            aria-label="Close table of contents"
            onClick={onClose}
          >
            <Icon path={CLOSE_ICON} size={14} />
          </button>
        </div>
      </div>
      <div ref={list} className="ra-toc-list">
        {rows.length === 0 ? <div className="ra-toc-empty">No headings</div> : null}
        {rows.map(({ entry, depth }) => {
          const expanded = !collapsed.has(entry.block)
          const isActive = entry.block === marked
          return (
            <div
              key={entry.block}
              data-toc={entry.block}
              className={`ra-toc-row${isActive ? ' ra-toc-active' : ''}`}
              style={{ paddingLeft: INDENT + depth * INDENT }}
            >
              {entry.children.length > 0 ? (
                <button
                  type="button"
                  className="ra-toc-disclosure"
                  aria-label={`${expanded ? 'Collapse' : 'Expand'} ${entry.title}`}
                  aria-expanded={expanded}
                  onClick={() => setCollapsed((c) => toggleCollapsed(c, entry.block))}
                >
                  <Icon path={CHEVRON_ICON} size={12} />
                </button>
              ) : reserve ? (
                <span className="ra-toc-disclosure" aria-hidden="true" />
              ) : null}
              <button
                type="button"
                className="ra-toc-title"
                title={entry.title}
                aria-current={isActive ? 'location' : undefined}
                onClick={() => onNavigate(entry.block)}
              >
                <span>{entry.title}</span>
              </button>
              {playable.has(entry.block) ? (
                <button
                  type="button"
                  className="ra-toc-play"
                  title="Read from here"
                  aria-label={`Read from ${entry.title}`}
                  onClick={() => onPlay(entry.block)}
                >
                  <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true">
                    <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
                  </svg>
                </button>
              ) : null}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
