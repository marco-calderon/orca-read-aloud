import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { buildDocument } from '../core/document.ts'
import { ClipInbox } from './clips.ts'
import { DocumentView, Gutter } from './DocumentView.tsx'
import { isFindShortcut, itemOfMatch } from './find.ts'
import { FindBar, IS_MAC, useFind } from './FindBar.tsx'
import { loadHighlight, type Highlight } from './highlight.ts'
import { playItems, resumeAfterSwitch, type ReadingMode } from './items.ts'
import { Marks } from './marks.ts'
import { FindMarks } from './findMarks.ts'
import { BACKEND_LABELS, DEFAULTS, useSettings } from './settings.ts'
import { Player, type PlayerState } from './player.ts'
import { Toolbar, type ToolbarActions } from './Toolbar.tsx'
import { Rewriter, webSpeechVoice, withRewrites, workerVoice } from './voices.ts'
import { headingAt, headingOfBlock, tableOfContents, tocRows } from './toc.ts'
import { TocPanel } from './TocPanel.tsx'

declare const RA_AUTOPLAY_CHECK: boolean
declare const RA_CHECK_BACKEND: string
declare const RA_CHECK_MODE: string

export type DocSource = { value: string; onReplace(listener: (value: string) => void): unknown }

function useDark(): boolean {
  const read = () => document.documentElement.classList.contains('dark')
  const [dark, setDark] = useState(read)
  useEffect(() => {
    const sub = orca.on('theme', () => setDark(read()))
    return () => sub.dispose()
  }, [])
  return dark
}

/** The document font size: Orca's preview uses 14px plus the editor zoom, which is what the
 *  file editor's size is with Orca's default settings. */
function useDocumentFontSize(): number {
  const [size, setSize] = useState(14)
  useEffect(() => {
    if (!orca.host.has('editor.readTypography')) return
    let live = true
    orca.host.call('editor.readTypography').then(
      (t) => live && setSize(t.fontSize),
      () => undefined
    )
    const sub = orca.on('editor.typography.changed', (t) => setSize(t.fontSize))
    return () => {
      live = false
      sub.dispose()
    }
  }, [])
  return size
}

/** Scrolls `el` into the reading band of `scroller` when it has left it. */
function keepInView(scroller: HTMLElement, el: HTMLElement, smooth: boolean): void {
  const view = scroller.getBoundingClientRect()
  const rect = el.getBoundingClientRect()
  const top = rect.top - view.top
  if (top >= view.height * 0.15 && rect.bottom - view.top <= view.height * 0.75) return
  scroller.scrollTo({
    top: scroller.scrollTop + top - view.height * 0.3,
    behavior: smooth ? 'smooth' : 'instant'
  })
}

const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End'])

/** A key in the open reading mode list: it belongs to the list, not to the player or find. */
const inMenu = (e: KeyboardEvent) => !!(e.target as Element | null)?.closest?.('[role="listbox"]')

export function App(props: { source: DocSource; inbox: ClipInbox }) {
  const { source, inbox } = props
  const [text, setText] = useState(source.value)
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [state, setState] = useState<PlayerState>({ status: 'idle', item: -1, word: -1 })
  const [error, setError] = useState<string | null>(null)
  const [following, setFollowing] = useState(true)
  const [tocOpen, setTocOpen] = useState(false)
  const dark = useDark()
  const fontSize = useDocumentFontSize()
  const body = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const marks = useRef<Marks | null>(null)
  const loaded = useSettings()
  const settings = loaded ?? DEFAULTS
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  useEffect(() => {
    source.onReplace((value) => setText(value))
  }, [source])

  const doc = useMemo(
    () =>
      buildDocument(text, {
        highlight: highlight ?? undefined,
        readCode: settings.readCodeBlocks
      }),
    [text, highlight, settings.readCodeBlocks]
  )
  const { summaryWordLimit } = settings
  // The mode the toolbar picked, until the setting it writes comes back (or fails).
  const [chosenMode, setChosenMode] = useState<ReadingMode | null>(null)
  useEffect(() => setChosenMode(null), [settings.mode])
  const mode = (RA_CHECK_MODE || chosenMode || settings.mode) as ReadingMode
  const chooseMode = (next: ReadingMode) => {
    setChosenMode(next)
    orca.settings.set('mode', next).catch((e: unknown) => {
      setChosenMode(null)
      setError(`Could not save the reading mode: ${e instanceof Error ? e.message : String(e)}`)
    })
  }
  const items = useMemo(() => playItems(doc, mode, summaryWordLimit), [doc, mode, summaryWordLimit])
  const playable = useMemo(() => new Set(items.map((it) => it.block)), [items])
  const toc = useMemo(() => tableOfContents(doc), [doc])

  useEffect(() => {
    if (highlight || !/^\s*(?:```|~~~)\s*[\w+#-]/m.test(text)) return
    let live = true
    loadHighlight().then(
      (h) => live && setHighlight(() => h),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [text, highlight])

  const player = useMemo(() => new Player(setState, setError), [])
  const rewriter = useMemo(() => new Rewriter(), [])
  // New items stop the voice. A new mode for the same document goes on from the same block.
  const placed = useRef({ doc, items })
  useEffect(() => {
    const before = placed.current
    placed.current = { doc, items }
    const switched = before.doc === doc && before.items !== items
    player.setItems(
      items,
      switched ? resumeAfterSwitch(player.current, before.items, items) : undefined
    )
  }, [player, doc, items])
  const { voice, speed, language, volume } = settings
  const backend = (RA_CHECK_BACKEND || settings.backend) as typeof settings.backend
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  useEffect(() => {
    if (!loaded) return
    const options = { backend, voice, speed, lang: language }
    player.setVoice(
      withRewrites(
        backend === 'webspeech'
          ? webSpeechVoice(options, () => volumeRef.current)
          : workerVoice(options, inbox),
        rewriter
      )
    )
  }, [player, rewriter, inbox, loaded, backend, voice, speed, language])
  useEffect(() => player.setVolume(volume), [player, volume])
  useEffect(() => player.setSpeed(speed), [player, speed])
  useEffect(() => () => player.stop(), [player])

  useEffect(() => {
    if (!loaded || backend !== 'kokoro') return
    // Starts the Kokoro helper while the person reads, so the first sentence comes quickly.
    orca.plugin.request('tts.status', {}, { timeoutMs: 60_000 }).then(
      (status) => !status.kokoro.ok && setError(`Kokoro: ${status.kokoro.error}`),
      () => undefined
    )
  }, [loaded, backend])

  useEffect(() => {
    marks.current = new Marks(body.current!)
    return () => marks.current?.dispose()
  }, [])

  // The highlight follows the player; the view follows the highlight unless the person scrolled.
  useLayoutEffect(() => {
    const item = state.item >= 0 ? (items[state.item] ?? null) : null
    // A rewritten block has no word on the page that matches the voice: the block is marked.
    const word = state.status === 'idle' || item?.rewrite ? -1 : state.word
    const el = marks.current?.show(item, word) ?? null
    if (el && following && settings.autoScroll && state.status !== 'idle' && scroller.current) {
      keepInView(scroller.current, el, true)
    }
  }, [state, items, doc, following, settings.autoScroll])

  // A scroll the person makes stops follow until F or the Follow button.
  useEffect(() => {
    const el = scroller.current!
    const manual = () => {
      if (player.current.status !== 'idle') setFollowing(false)
    }
    const onKey = (e: KeyboardEvent) => SCROLL_KEYS.has(e.key) && !inMenu(e) && manual()
    const onPointer = (e: PointerEvent) => e.target === el && manual()
    el.addEventListener('wheel', manual, { passive: true })
    el.addEventListener('touchmove', manual, { passive: true })
    el.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('wheel', manual)
      el.removeEventListener('touchmove', manual)
      el.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [player])

  /** The first sentence of the first block at the top of the view: where Space starts. */
  const firstVisibleItem = (): number => {
    const view = scroller.current?.getBoundingClientRect()
    if (!view || !body.current) return 0
    for (const el of body.current.querySelectorAll<HTMLElement>('[data-b]')) {
      if (el.getBoundingClientRect().bottom > view.top + 8) {
        const index = items.findIndex((it) => it.block >= Number(el.dataset.b))
        if (index >= 0) return index
      }
    }
    return 0
  }

  const find = useFind({
    body,
    scroller,
    revision: items,
    // A step to a match is like a scroll: the view stops following the voice.
    onNavigate: () => player.current.status !== 'idle' && setFollowing(false)
  })
  const findRef = useRef(find)
  findRef.current = find

  /** Plays from the sentence that holds the current match. */
  const playMatch = () => {
    const start = find.currentRange()?.startContainer
    const from = start instanceof Element ? start : start?.parentElement
    const word = from?.closest<HTMLElement>('[data-e]')
    const block = from?.closest<HTMLElement>('[data-b]')
    const index = itemOfMatch(
      items,
      word ? Number(word.dataset.e) : null,
      block ? Number(block.dataset.b) : null
    )
    if (index < 0) return
    setError(null)
    setFollowing(true)
    player.play(index)
  }

  // Cmd+F (Ctrl+F) opens the find bar, as in Orca's preview. The bar handles its own keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isFindShortcut(e, IS_MAC) || inMenu(e)) return
      e.preventDefault()
      findRef.current.show()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const actions: ToolbarActions = {
    toggle: () => {
      setError(null)
      if (player.current.status === 'idle') setFollowing(true)
      player.toggle(firstVisibleItem())
    },
    stop: () => player.stop(),
    step: (delta, unit) => player.step(delta, unit),
    toggleToc: () => setTocOpen((o) => !o),
    follow: () => {
      setFollowing(true)
      const el = body.current?.querySelector<HTMLElement>('.ra-el-word, .ra-el-sentence')
      const item = items[player.current.item]
      const target =
        el ?? body.current?.querySelector<HTMLElement>(`[data-e="${item?.words[0]?.el}"]`)
      if (target && scroller.current) keepInView(scroller.current, target, true)
    }
  }
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!settingsRef.current.shortcuts || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]') || inMenu(e)) return
      const a = actionsRef.current
      const run: Record<string, () => void> = {
        ' ': a.toggle,
        Escape: a.stop,
        ArrowLeft: () => a.step(-1, 'sentence'),
        ArrowRight: () => a.step(1, 'sentence'),
        ArrowUp: () => a.step(-1, 'block'),
        ArrowDown: () => a.step(1, 'block'),
        f: a.follow,
        F: a.follow
      }
      const handler = run[e.key]
      if (!handler) return
      e.preventDefault()
      // A focused toolbar button would also "click" on Space; the shortcut already ran.
      if (e.key === ' ' && target?.closest('button')) (target as HTMLButtonElement).blur()
      handler()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!RA_AUTOPLAY_CHECK) return
    const timer = setTimeout(() => {
      // Find and the table of contents on the drawn document, then the voice.
      const root = body.current
      if (root) {
        const first = doc.blocks.find((b) => b.kind === 'paragraph')?.words[0]?.text ?? ''
        const matches = new FindMarks().search(root, first).length
        console.error(`[ra-check] find "${first}" matches=${matches}`)
      }
      const titles = tocRows(toc, new Set()).map((r) => r.entry.title)
      console.error(`[ra-check] toc ${titles.length}: ${titles.join(' | ')}`)
      player.play(0)
    }, 1500)
    return () => clearTimeout(timer)
  }, [player])
  const checked = useRef('')
  useEffect(() => {
    const step = `${state.status} item=${state.item} word=${state.word >= 0}`
    if (RA_AUTOPLAY_CHECK && step !== checked.current) {
      checked.current = step
      console.error(
        `[ra-check] ${state.status} item=${state.item} word=${state.word} marks=${CSS.highlights.get('ra-word')?.size}/${CSS.highlights.get('ra-sentence')?.size} text=${String(CSS.highlights.get('ra-word')?.values().next().value ?? '')}`
      )
    }
    if (RA_AUTOPLAY_CHECK && state.item >= 2 && state.status !== 'idle') player.stop()
  }, [player, state])
  useEffect(() => {
    if (RA_AUTOPLAY_CHECK && error) console.error(`[ra-check] error ${error}`)
  }, [error])

  const playBlock = (block: number) => {
    setError(null)
    setFollowing(true)
    player.play(items.findIndex((it) => it.block === block))
  }
  const activeBlock = state.item >= 0 ? (items[state.item]?.block ?? -1) : -1

  // Table of contents. The active entry is the section the voice reads while the view follows
  // it, else the section at the top of the view.
  const [viewHeading, setViewHeading] = useState(-1)
  useEffect(() => {
    const el = scroller.current
    if (!tocOpen || !el) return
    // The browser sends at most one scroll event per frame, so each one measures.
    const measure = () => {
      const view = el.getBoundingClientRect()
      const tops = tocRows(toc, new Set()).flatMap(({ entry }) => {
        const h = body.current?.querySelector(`[data-b="${entry.block}"]`)
        return h ? [{ block: entry.block, top: h.getBoundingClientRect().top - view.top }] : []
      })
      setViewHeading(headingAt(tops, Math.max(24, view.height * 0.15)))
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    return () => el.removeEventListener('scroll', measure)
  }, [tocOpen, toc])
  const readingFollowed = state.status !== 'idle' && following && settings.autoScroll
  const tocActive =
    readingFollowed && activeBlock >= 0 ? headingOfBlock(toc, activeBlock) : viewHeading

  /** Puts a heading at the top of the view, as Orca's preview does: at once, 12px below the
   *  edge. Like any scroll the person makes, it stops follow. */
  const goToHeading = (block: number) => {
    const el = scroller.current
    const heading = body.current?.querySelector<HTMLElement>(`[data-b="${block}"]`)
    if (!el || !heading) return
    if (player.current.status !== 'idle') setFollowing(false)
    const top = heading.getBoundingClientRect().top - el.getBoundingClientRect().top
    el.scrollTo({ top: Math.max(0, el.scrollTop + top - 12), behavior: 'instant' })
  }

  return (
    <div
      className={`ra-root ${dark ? 'markdown-dark' : 'markdown-light'}`}
      style={
        {
          '--ra-word-color': settings.wordColor || undefined,
          '--ra-sentence-color': settings.sentenceColor || undefined
        } as CSSProperties
      }
    >
      <Toolbar
        state={state}
        empty={items.length === 0}
        following={following}
        voiceLabel={`${BACKEND_LABELS[backend]}${voice ? ` · ${voice}` : ''}`}
        tocOpen={tocOpen}
        mode={mode}
        onMode={chooseMode}
        actions={actions}
      />
      {error ? (
        <div className="ra-error" role="alert">
          {error}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ) : null}
      <div className="ra-content">
        <TocPanel
          open={tocOpen}
          toc={toc}
          active={tocActive}
          playable={playable}
          onNavigate={goToHeading}
          onPlay={playBlock}
          onClose={() => setTocOpen(false)}
        />
        <FindBar find={find} onPlay={playMatch} onClosed={() => scroller.current?.focus()} />
        <div
          ref={scroller}
          className="markdown-preview ra-scroller"
          tabIndex={-1}
          style={{ fontSize }}
        >
          <div ref={body} className="markdown-body" translate="no">
            <DocumentView tree={doc.tree} />
            <Gutter
              body={body}
              hoverArea={scroller}
              playable={playable}
              activeBlock={activeBlock}
              revision={doc}
              onPlay={playBlock}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
