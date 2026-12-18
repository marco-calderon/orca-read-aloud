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
  const { loadHighlight } = await import('./highlight.ts')
  await Promise.all([loadHighlight(['ts', 'js', 'python']), import('mermaid')])
}

document.addEventListener('click', (event) => {
  const link = (event.target as Element | null)?.closest?.('a[href]')
  const href = link?.getAttribute('href') ?? ''
  if (/^(https?:|mailto:)/i.test(href)) {
    event.preventDefault()
    void orca.shell?.openExternal(href)
  }
})

createRoot(document.getElementById('root')!).render(<App source={session} inbox={inbox} />)
