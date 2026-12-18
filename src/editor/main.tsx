import 'katex/dist/katex.min.css'
import './markdown.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { ClipInbox } from './clips.ts'

const inbox = new ClipInbox()
orca.plugin.on('tts.chunk', (chunk) => inbox.add(chunk))

const editor = orca.document
if (!editor) throw new Error('Read Aloud runs as a custom editor')
// Read-only: the view never calls change(), so it never writes the file.
const session = await editor.session<string>()

declare const RA_SHOT_WAIT: boolean
if (RA_SHOT_WAIT) {
  const [{ loadHighlight }, { loadMermaid }] = await Promise.all([
    import('./highlight.ts'),
    import('./mermaid.tsx')
  ])
  await Promise.all([loadHighlight(), loadMermaid()])
}

document.addEventListener('click', (event) => {
  const link = (event.target as Element | null)?.closest?.('a[href]')
  const href = link?.getAttribute('href') ?? ''
  if (/^(https?:|mailto:)/i.test(href)) {
    event.preventDefault()
    void orca.shell?.openExternal(href)
  } else if (href.startsWith('#')) {
    // In-page links, footnotes included. Document links (#orca-doc-link=) need Orca's file
    // index, which a plugin frame does not get, so they do nothing.
    event.preventDefault()
    anchorTarget(href.slice(1))?.scrollIntoView({ block: 'start' })
  }
})

/** The element a `#name` link goes to; the sanitizer prefixes authored ids with user-content-. */
function anchorTarget(name: string): HTMLElement | null {
  let id = name
  try {
    id = decodeURIComponent(name)
  } catch {
    // Keep the name as written.
  }
  if (!id || id.startsWith('orca-doc-link=')) return null
  for (const candidate of [id, `user-content-${id}`, `user-content-user-content-${id}`]) {
    const el = document.getElementById(candidate)
    if (el) return el
  }
  return null
}

createRoot(document.getElementById('root')!).render(<App source={session} inbox={inbox} />)
