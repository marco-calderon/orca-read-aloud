import { useEffect, useState } from 'react'
import type { BackendId } from '../protocol.ts'
import type { ReadingMode } from './items.ts'

export type Settings = {
  backend: BackendId
  voice: string
  speed: number
  volume: number
  language: string
  mode: ReadingMode
  summaryWordLimit: number
  wordColor: string
  sentenceColor: string
  autoScroll: boolean
  readCodeBlocks: boolean
  shortcuts: boolean
}

export const DEFAULTS: Settings = {
  backend: 'kokoro',
  voice: '',
  speed: 1,
  volume: 1,
  language: 'en-us',
  mode: 'normal',
  summaryWordLimit: 40,
  wordColor: '',
  sentenceColor: '',
  autoScroll: true,
  readCodeBlocks: false,
  shortcuts: true
}

function read(values: Record<string, unknown>): Settings {
  const out = { ...DEFAULTS } as Record<string, unknown>
  for (const key of Object.keys(DEFAULTS)) {
    const value = values[key]
    if (value !== undefined && value !== null && typeof value === typeof out[key]) out[key] = value
  }
  return out as Settings
}

/** The plugin's settings, live: a change in Orca's Settings applies at once. */
export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null)
  useEffect(() => {
    let live = true
    const load = () =>
      orca.settings.get().then(
        (values) => live && setSettings(read(values)),
        () => live && setSettings(DEFAULTS)
      )
    void load()
    const sub = orca.settings.onDidChange(() => void load())
    return () => {
      live = false
      sub.dispose()
    }
  }, [])
  return settings
}

export const BACKEND_LABELS: Record<BackendId, string> = {
  kokoro: 'Kokoro',
  webspeech: 'Web Speech',
  elevenlabs: 'ElevenLabs',
  openai: 'OpenAI',
  google: 'Google'
}
