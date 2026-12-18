# Read Aloud for Orca

An [Orca](https://github.com/stablyai/orca) plugin that reads a markdown file aloud and
highlights each word as it is spoken.

- A **Read Aloud** view for `.md` files, beside Source. It renders the file with the same
  parser, plugins and styles as Orca's preview: GitHub tables, task lists, footnotes and
  alerts, front matter, math, Mermaid diagrams, colored code, document links (`[[Doc]]`) and
  sanitized HTML.
- A play button at the left of each block. The voice reads from there to the end.
- A reading mode menu in the toolbar: Normal, Spoken (a language model rewrites each block)
  or Summary.
- The spoken word is highlighted and its sentence is tinted. The view scrolls with the voice.
- Find in the document with Cmd+F (Ctrl+F), like in Orca's preview.
- A table of contents at the left, like in Orca's preview. It marks the section you read.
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

## Reading modes

Pick the mode in the menu at the right of the toolbar, beside the voice name, or set
**Reading mode** in **Settings → Plugins → Read Aloud**. The menu writes the same setting, so
the two always agree.

- If the voice is reading, it starts again in the new mode at the start of the same block.
- If the voice is paused, it stops at the start of that block. Space reads from there.
- In the open menu, the Up and Down arrows, Home and End move, a letter goes to the mode with
  that letter, and Enter or Space selects. Esc or a click outside closes the menu. Esc in the
  menu does not stop the voice, and the player keys do not work until the menu closes.

| Mode | What you hear | Highlight |
|---|---|---|
| Normal | The text as written, sentence by sentence | Word and sentence |
| Spoken | A language model rewrites each block so it sounds natural: symbols, numbers, paths and table rows become spoken sentences. Code blocks and headings of plain words stay as written. | The block |
| Summary | A short summary of each paragraph that has at least **Summary: short paragraph limit** words (default 40). Shorter paragraphs and other blocks are read as written. | The paragraph |

The **Language model** setting selects the model:

| Language model | Needs | Default model |
|---|---|---|
| Claude Code CLI (default) | `claude` installed and signed in. If your sign-in is not in `~/.claude`, set **Claude config folder** (the `CLAUDE_CONFIG_DIR` you use). | `haiku` |
| Anthropic API | **Anthropic API key** (stored as plain text in Orca's settings) | `claude-haiku-5-5` |
| Ollama | Ollama running at **Ollama URL** (default `http://localhost:11434`) with the model pulled | `llama3.2` |

**Language model name** overrides the default. Each rewrite takes some seconds, so the view
prepares the next blocks while one plays. Rewrites are cached with the audio clips.

## Use

| Key (view has focus) | Action |
|---|---|
| Space | Play or pause. With nothing played, it starts at the first block in view. |
| Esc | Stop |
| Left / Right | Previous / next sentence |
| Up / Down | Previous / next block |
| F | Follow the voice again after you scroll |
| Cmd+F (Ctrl+F on Windows and Linux) | Find in the document. With the find bar open, it selects the text you look for. |

The find bar works like the one in Orca's markdown preview:

- Case does not matter. The bar shows the current match and the count, such as `3/12`.
- Enter or the down arrow goes to the next match. Shift+Enter or the up arrow goes to the
  previous match. At the last match, it goes back to the first.
- The play button in the bar reads from the sentence that holds the current match.
- Esc or the X button closes the bar. Esc in the bar does not stop the voice. While you type in
  the bar, Space and the arrow keys do not control the voice.

The **Table of Contents** button at the left of the toolbar opens the table of contents, like
the one in Orca's markdown preview:

- It lists the headings H1 to H5 as a tree. The arrow at the left of a heading collapses or
  expands it. H1 to H4 in the panel header collapse to that level; H5 expands all.
- Click a heading to show it at the top of the view. While the voice reads, this stops follow,
  like a scroll. Press F or Follow to follow the voice again.
- The marked heading is the section at the top of the view. While the view follows the voice,
  it is the section the voice reads.
- The play button at the right of a heading reads from that heading.
- The X button or the toolbar button closes the panel. It has no keyboard shortcut, as in Orca.

- Code and diagram blocks say "Code block, N lines" and are skipped. The **Read code blocks**
  setting reads them line by line.
- Tables are read row by row. Images read their alt text. Links read their text only.
- An alert (`> [!NOTE]`) reads its label first, then its text. Front matter, footnote
  numbers and HTML blocks outside markdown paragraphs are shown but not read.
- Relative images and document links (`[[Doc]]`) do not open in the view: a plugin view does
  not get the path of its file.
- Clips are cached in `~/Library/Caches/orca-read-aloud` (macOS) or
  `~/.cache/orca-read-aloud`, up to 500 MB. **Read Aloud: Clear Audio Cache** in the command
  palette, or the **Clear the audio cache** setting, empties it.

## Settings

Backend, voice, speed, volume, language, reading mode, summary limit, language model,
highlight colors, follow, read code blocks, keyboard shortcuts, Python for Kokoro, the cloud
keys and models, and clear cache.

## Develop

```sh
npm install
npm test               # parser, sentences, timing, alignment, cache, worker, cloud requests
npm run build          # bundles the view into editor/dist (committed: Orca has no build step)
orca plugin dev load . --json   # then --approve <fingerprint> as above
```

`node scripts/build.mjs --shot-wait` makes a bundle that waits for code colors before its
first paint, for `orca plugin shot`. `--autoplay-check[=<backend>]` plays the first sentence on
load and logs find matches, the table of contents and the player states to `orca plugin logs`.
Never commit a bundle built with these.

## License

MIT. Parts of the markdown pipeline and its styles are adapted from
[Orca](https://github.com/stablyai/orca) (MIT, Copyright (c) 2026 Lovecast Inc.). The view
bundles [Geist](https://github.com/vercel/geist-font) (SIL Open Font License 1.1, see
`src/editor/fonts/Geist-OFL.txt`) and icons from [Lucide](https://lucide.dev) (ISC).
