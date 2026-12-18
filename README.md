# Read Aloud for Orca

An [Orca](https://github.com/stablyai/orca) plugin that reads a markdown file aloud and
highlights each word as it is spoken.

- A **Read Aloud** view for `.md` files, beside Source. It renders the file like Orca's
  preview: GitHub tables and task lists, math, Mermaid diagrams and colored code.
- A play button at the left of each block. The voice reads from there to the end.
- The spoken word is highlighted and its sentence is tinted. The view scrolls with the voice.
- Voices: **Kokoro** (local, default), **Web Speech** (system voices), **ElevenLabs**,
  **OpenAI** and **Google Cloud**.

## Install

```sh
orca plugin install marco-calderon/orca-read-aloud --json
```

The plugin runs its own Node worker (to start Kokoro and call the cloud voices), so Orca asks
for approval. The first command stops with `approval_required` and prints the exact command
with a fingerprint. Read the access it lists, then run it:

```sh
orca plugin install marco-calderon/orca-read-aloud --approve <fingerprint from the first command> --json
```

You can also install from **Settings → Plugins** with the Git URL
`https://github.com/marco-calderon/orca-read-aloud`.

Open a `.md` file and pick **Read Aloud** in the view toggle beside **Source**.

### Kokoro (the default voice)

Kokoro runs on your computer. The plugin uses an existing
[kokoro-tts](https://github.com/nazdridoy/kokoro-tts) install:

- It finds Python from the first line of `~/.local/bin/kokoro-tts`. That Python must have
  `kokoro_onnx`.
- It reads the model from `~/.local/share/kokoro-tts/kokoro-v1.0.onnx` and
  `voices-v1.0.bin`.

If your Python is in another place, set **Python for Kokoro** in the plugin settings.

### Cloud voices

Set the backend and its API key in **Settings → Plugins → Read Aloud**. The keys are stored as
plain text in Orca's settings.

| Backend | Key setting | Word timing |
|---|---|---|
| ElevenLabs | ElevenLabs API key | Exact (character timestamps) |
| OpenAI | OpenAI API key | Estimated |
| Google Cloud | Google Cloud API key (Text-to-Speech API on) | Exact for voices with SSML marks, else estimated |

## Use

| Key (view has focus) | Action |
|---|---|
| Space | Play or pause. With nothing played, it starts at the first block in view. |
| Esc | Stop |
| Left / Right | Previous / next sentence |
| Up / Down | Previous / next block |
| F | Follow the voice again after you scroll |

- Code and diagram blocks say "Code block, N lines" and are skipped. The **Read code blocks**
  setting reads them line by line.
- Tables are read row by row. Images read their alt text. Links read their text only.
- Clips are cached in `~/Library/Caches/orca-read-aloud` (macOS) or
  `~/.cache/orca-read-aloud`, up to 500 MB. **Read Aloud: Clear Audio Cache** in the command
  palette, or the **Clear the audio cache** setting, empties it.

## Settings

Backend, voice, speed, volume, language, reading mode, highlight colors, follow, read code
blocks, keyboard shortcuts, Python for Kokoro, the cloud keys and models, and clear cache.

The **Spoken** and **Summary** reading modes and the summary word limit are for v1.1. Until
then the view says so and reads the text as written.

## Develop

```sh
npm install
npm test               # parser, sentences, timing, alignment, cache, worker, cloud requests
npm run build          # bundles the view into editor/dist (committed: Orca has no build step)
orca plugin dev load . --json   # then --approve <fingerprint> as above
```

`node scripts/build.mjs --shot-wait` makes a bundle that waits for code colors before its
first paint, for `orca plugin shot`. `--autoplay-check[=<backend>]` plays the first sentence on
load and logs the player states to `orca plugin logs`. Never commit a bundle built with these.

## License

MIT
