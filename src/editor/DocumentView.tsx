import type { Root } from 'hast'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject
} from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { blockAt, type Marker } from './gutter.ts'
import { MermaidDiagram } from './mermaid.tsx'

type DivProps = { className?: string; 'data-source'?: string; [key: string]: unknown }
type PreProps = ComponentProps<'pre'> & { 'data-b'?: number }

/** The rendered markdown. Memoized: playback never re-renders it, highlights are DOM classes. */
export const DocumentView = memo(function DocumentView(props: { tree: Root }) {
  return toJsxRuntime(props.tree, {
    Fragment,
    jsx,
    jsxs,
    components: {
      div: (p: DivProps) =>
        p.className?.split(' ').includes('ra-mermaid') ? (
          <MermaidDiagram {...p} source={p['data-source'] ?? ''} children={undefined} />
        ) : (
          <div {...p} />
        ),
      pre: (p: PreProps) => (p['data-b'] === undefined ? <pre {...p} /> : <CodeBlock {...p} />)
    }
  })
})

/** A code block as in Orca's preview: a copy button shows at its top right on hover. */
function CodeBlock(props: PreProps) {
  const pre = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = () => {
    const text = pre.current?.querySelector('code')?.textContent ?? pre.current?.textContent ?? ''
    copyText(text.replace(/\n$/, '')).then(
      (ok) => ok && setCopied(true),
      () => undefined
    )
  }
  return (
    <div className="code-block-wrapper">
      <pre ref={pre} {...props} />
      <button
        type="button"
        className="code-block-copy-btn"
        onClick={copy}
        aria-label="Copy code"
        title="Copy code"
      >
        {copied ? (
          <>
            <svg viewBox="0 0 24 24" width="14" height="14" {...ICON}>
              <path d="M20 6 9 17l-5-5" />
            </svg>
            <span className="code-block-copy-label">Copied</span>
          </>
        ) : (
          <svg viewBox="0 0 24 24" width="14" height="14" {...ICON}>
            <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
          </svg>
        )}
      </button>
    </div>
  )
}

// Lucide icon style (ISC License, Copyright (c) Lucide Contributors).
const ICON = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true
} as const

/** The clipboard API, or the copy command where the frame has no clipboard permission. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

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
