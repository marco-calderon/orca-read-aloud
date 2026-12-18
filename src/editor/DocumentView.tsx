import type { Root } from 'hast'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { memo, useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { blockAt, type Marker } from './gutter.ts'
import { MermaidDiagram } from './mermaid.tsx'

type DivProps = { className?: string; 'data-source'?: string; [key: string]: unknown }

/** The rendered markdown. Memoized: playback never re-renders it, highlights are DOM classes. */
export const DocumentView = memo(function DocumentView(props: { tree: Root; dark: boolean }) {
  const { tree, dark } = props
  return toJsxRuntime(tree, {
    Fragment,
    jsx,
    jsxs,
    components: {
      div: (p: DivProps) =>
        p.className?.split(' ').includes('ra-mermaid') ? (
          <MermaidDiagram {...p} source={p['data-source'] ?? ''} dark={dark} children={undefined} />
        ) : (
          <div {...p} />
        )
    }
  })
})

/** Play buttons at the left of each block that has something to read. A button shows while the
 *  pointer is on its block's row, the gutter included; for nested blocks the innermost wins. */
export function Gutter(props: {
  body: RefObject<HTMLElement | null>
  hoverArea: RefObject<HTMLElement | null>
  playable: Set<number>
  activeBlock: number
  revision: unknown
  onPlay: (block: number) => void
}) {
  const { body, hoverArea, playable, activeBlock, revision, onPlay } = props
  const [markers, setMarkers] = useState<Marker[]>([])
  const [hovered, setHovered] = useState(-1)
  useLayoutEffect(() => {
    const root = body.current
    if (!root) return
    const measure = () => {
      const origin = root.getBoundingClientRect().top
      const next: Marker[] = []
      for (const el of root.querySelectorAll<HTMLElement>('[data-b]')) {
        const block = Number(el.dataset.b)
        if (!playable.has(block)) continue
        const rect = el.getBoundingClientRect()
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 24
        next.push({
          block,
          top: rect.top - origin + Math.max(0, (lineHeight - 20) / 2),
          start: rect.top - origin,
          end: rect.bottom - origin
        })
      }
      setMarkers(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [body, playable, revision])

  useEffect(() => {
    const area = hoverArea.current
    const root = body.current
    if (!area || !root) return
    const onMove = (e: PointerEvent) => {
      setHovered(blockAt(markers, e.clientY - root.getBoundingClientRect().top))
    }
    const onLeave = () => setHovered(-1)
    area.addEventListener('pointermove', onMove)
    area.addEventListener('pointerleave', onLeave)
    return () => {
      area.removeEventListener('pointermove', onMove)
      area.removeEventListener('pointerleave', onLeave)
    }
  }, [hoverArea, body, markers])

  return (
    <div className="ra-gutter" aria-label="Play from block">
      {markers.map((m) => (
        <button
          key={m.block}
          type="button"
          className={`ra-play${m.block === hovered ? ' ra-play-shown' : ''}${m.block === activeBlock ? ' ra-play-active' : ''}`}
          style={{ top: m.top }}
          title="Read from here"
          aria-label="Read from here"
          onClick={() => onPlay(m.block)}
        >
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
          </svg>
        </button>
      ))}
    </div>
  )
}
