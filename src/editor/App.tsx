import { useEffect, useMemo, useRef, useState } from 'react'
import { buildDocument, type SpeechDoc } from '../core/document.ts'
import { sentenceText } from '../core/sentences.ts'
import { ClipInbox } from './clips.ts'
import { DocumentView, Gutter } from './DocumentView.tsx'
import { loadHighlight, type Highlight } from './highlight.ts'
import { Player, type PlayItem, type PlayerState } from './player.ts'
import { workerVoice } from './voices.ts'

declare const RA_AUTOPLAY_CHECK: boolean

export type DocSource = { value: string; onReplace(listener: (value: string) => void): unknown }

function playItems(doc: SpeechDoc): PlayItem[] {
  return doc.blocks.flatMap((block) =>
    block.sentences.map((s, sentence) => ({
      block: block.id,
      sentence,
      text: sentenceText(block.words, s),
      words: block.words.slice(s.start, s.end)
    }))
  )
}

function useDark(): boolean {
  const read = () => document.documentElement.classList.contains('dark')
  const [dark, setDark] = useState(read)
  useEffect(() => {
    const sub = orca.on('theme', () => setDark(read()))
    return () => sub.dispose()
  }, [])
  return dark
}

export function App(props: { source: DocSource; inbox: ClipInbox }) {
  const { source, inbox } = props
  const [text, setText] = useState(source.value)
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [state, setState] = useState<PlayerState>({ status: 'idle', item: -1, word: -1 })
  const [error, setError] = useState<string | null>(null)
  const dark = useDark()
  const body = useRef<HTMLDivElement>(null)

  useEffect(() => {
    source.onReplace((value) => setText(value))
  }, [source])

  const doc = useMemo(
    () => buildDocument(text, { highlight: highlight ?? undefined }),
    [text, highlight]
  )
  const items = useMemo(() => playItems(doc), [doc])
  const playable = useMemo(() => new Set(items.map((it) => it.block)), [items])

  useEffect(() => {
    const langs = [...text.matchAll(/^\s*(?:```|~~~)\s*([\w+#-]+)/gm)].map((m) => m[1])
    if (langs.length === 0) return
    let live = true
    loadHighlight(langs).then(
      (h) => live && setHighlight(() => h),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [text])

  const player = useMemo(() => new Player(setState, setError), [])
  useEffect(() => player.setItems(items), [player, items])
  useEffect(() => {
    player.setVoice(
      workerVoice({ backend: 'kokoro', voice: 'af_heart', speed: 1, lang: 'en-us' }, inbox)
    )
  }, [player, inbox])
  useEffect(() => () => player.stop(), [player])

  useEffect(() => {
    if (!RA_AUTOPLAY_CHECK) return
    const timer = setTimeout(() => player.play(0), 1500)
    return () => clearTimeout(timer)
  }, [player])
  useEffect(() => {
    if (RA_AUTOPLAY_CHECK)
      console.error(`[ra-check] ${state.status} item=${state.item} word=${state.word}`)
    if (RA_AUTOPLAY_CHECK && state.item >= 1 && state.status !== 'idle') player.stop()
  }, [player, state])
  useEffect(() => {
    if (RA_AUTOPLAY_CHECK && error) console.error(`[ra-check] error ${error}`)
  }, [error])

  useEffect(() => {
    // Starts the Kokoro helper while the person reads, so the first sentence comes quickly.
    orca.plugin.request('tts.status', {}, { timeoutMs: 60_000 }).then(
      (status) => !status.kokoro.ok && setError(`Kokoro: ${status.kokoro.error}`),
      () => undefined
    )
  }, [])

  const playBlock = (block: number) => {
    setError(null)
    player.play(items.findIndex((it) => it.block === block))
  }
  const activeBlock = state.item >= 0 ? (items[state.item]?.block ?? -1) : -1
  const busy = state.status !== 'idle'

  return (
    <div className={`ra-root ${dark ? 'markdown-dark' : 'markdown-light'}`}>
      <div className="ra-toolbar" role="toolbar" aria-label="Read aloud">
        <button
          type="button"
          onClick={() => (busy ? player.stop() : playBlock(items[0]?.block ?? 0))}
          disabled={items.length === 0}
        >
          {busy ? 'Stop' : 'Read all'}
        </button>
        <span className="ra-status">
          {state.status === 'loading'
            ? 'Preparing voice…'
            : state.status === 'playing'
              ? 'Reading'
              : ''}
        </span>
      </div>
      {error ? (
        <div className="ra-error" role="alert">
          {error}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ) : null}
      <div className="markdown-preview ra-scroller">
        <div ref={body} className="markdown-body" translate="no">
          <DocumentView tree={doc.tree} dark={dark} />
          <Gutter
            body={body}
            playable={playable}
            activeBlock={activeBlock}
            revision={doc}
            onPlay={playBlock}
          />
        </div>
      </div>
    </div>
  )
}
