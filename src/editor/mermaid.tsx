import { useEffect, useRef, useState } from 'react'

type MermaidApi = typeof import('mermaid').default

let api: Promise<MermaidApi> | null = null
let count = 0

function load(dark: boolean): Promise<MermaidApi> {
  api ??= import('mermaid').then((m) => m.default)
  return api.then((mermaid) => {
    mermaid.initialize({
      startOnLoad: false,
      theme: dark ? 'dark' : 'default',
      securityLevel: 'strict'
    })
    return mermaid
  })
}

/** Renders a mermaid diagram; shows the source while it loads or when it fails. */
export function MermaidDiagram(props: { source: string; dark: boolean; [key: string]: unknown }) {
  const { source, dark, ...rest } = props
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const id = useRef(`ra-mermaid-${count++}`)
  useEffect(() => {
    let live = true
    load(dark)
      .then((mermaid) => mermaid.render(`${id.current}-${dark ? 'd' : 'l'}`, source))
      .then(
        (result) => {
          if (live) setSvg(result.svg)
        },
        (e: unknown) => {
          if (live) setError(e instanceof Error ? e.message : String(e))
        }
      )
    return () => {
      live = false
    }
  }, [source, dark])
  return (
    <div {...rest} className="ra-mermaid">
      {svg ? (
        <div className="ra-mermaid-svg" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <pre title={error ?? undefined}>
          <code>{source}</code>
        </pre>
      )}
    </div>
  )
}
