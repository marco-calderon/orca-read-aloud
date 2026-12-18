import { useEffect, useId, useState } from 'react'

// Diagrams as Orca's preview draws them: pele (a mermaid renderer) with Orca's options, then
// DOMPurify with Orca's settings. Colors come from the --pele-* variables in markdown.css, so a
// theme change needs no new drawing.

type Pele = typeof import('pele/lazy')
type Purify = typeof import('dompurify').default

const RENDER_OPTIONS = {
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
  fontFamilyMono: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
  maxEdges: 500,
  limit: 100_000,
  images: false
}

const SANITIZE = {
  USE_PROFILES: { html: true, svg: true, mathMl: true },
  FORBID_TAGS:
    'style image form input button select textarea datalist option optgroup fieldset legend label output'.split(
      ' '
    ),
  ADD_TAGS: ['foreignobject'],
  HTML_INTEGRATION_POINTS: { foreignobject: true }
}

let engine: Promise<{ pele: Pele; purify: Purify }> | null = null

export function loadMermaid() {
  engine ??= Promise.all([import('pele/lazy'), import('dompurify')]).then(([pele, purify]) => ({
    pele,
    purify: purify.default
  }))
  return engine
}

async function draw(source: string, idPrefix: string): Promise<string> {
  const { pele, purify } = await loadMermaid()
  let type: string | null = null
  try {
    type = pele.detectType(source)
  } catch {
    // Malformed front matter: render reports it.
  }
  await pele.load(type as never)
  const { svg } = pele.render(source, { ...RENDER_OPTIONS, idPrefix } as never)
  return purify.sanitize(svg, SANITIZE as never) as unknown as string
}

/** A diagram; while it loads the block is empty, on an error it shows the message and source. */
export function MermaidDiagram(props: { source: string; [key: string]: unknown }) {
  const { source, ...rest } = props
  const idPrefix = `ra-mermaid-${useId().replace(/[^\w-]/g, '')}`
  const [result, setResult] = useState<{ svg: string } | { error: string } | null>(null)
  useEffect(() => {
    let live = true
    draw(source, idPrefix).then(
      (svg) => live && setResult({ svg }),
      (e: unknown) =>
        live && setResult({ error: e instanceof Error ? e.message : 'Invalid mermaid syntax' })
    )
    return () => {
      live = false
    }
  }, [source, idPrefix])
  return (
    <div {...rest} className="ra-mermaid code-block-wrapper code-block-wrapper-diagram">
      {result && 'error' in result ? (
        <div className="mermaid-block">
          <div className="mermaid-error">Diagram error: {result.error}</div>
          <pre>
            <code>{source}</code>
          </pre>
        </div>
      ) : (
        <div
          className="mermaid-block"
          dangerouslySetInnerHTML={result ? { __html: result.svg } : undefined}
        />
      )}
    </div>
  )
}
