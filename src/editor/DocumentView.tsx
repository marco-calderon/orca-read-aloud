import type { Root } from 'hast'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { memo, useLayoutEffect, useState, type RefObject } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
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

type Marker = { block: number; top: number }

/** Play buttons at the left of each block that has something to read. */
export function Gutter(props: {
  body: RefObject<HTMLElement | null>
  playable: Set<number>
  activeBlock: number
  revision: unknown
  onPlay: (block: number) => void
}) {
  const { body, playable, activeBlock, revision, onPlay } = props
  const [markers, setMarkers] = useState<Marker[]>([])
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
        next.push({ block, top: rect.top - origin + Math.max(0, (lineHeight - 20) / 2) })
      }
      setMarkers(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [body, playable, revision])
  return (
    <div className="ra-gutter" aria-label="Play from block">
      {markers.map((m) => (
        <button
          key={m.block}
          type="button"
          className={`ra-play${m.block === activeBlock ? ' ra-play-active' : ''}`}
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
