// Bundles the editor view into editor/dist. Orca loads the plugin without a build step, so the
// bundle is committed; run `npm run build` after changing anything under src/.
import { build } from 'esbuild'
import { rmSync } from 'node:fs'

const watch = process.argv.includes('--watch')
// --shot-wait: the view waits for code colors and diagrams before its first paint, so
// `orca plugin shot` captures them. Never commit a bundle built with it.
const shotWait = process.argv.includes('--shot-wait')
// --autoplay-check: plays the first sentence on load and logs player states (manual audio check).
// --autoplay-check=<backend> also forces that backend, whatever the settings say.
const checkArg = process.argv.find((a) => a.startsWith('--autoplay-check'))
const autoplayCheck = Boolean(checkArg)
const checkBackend = checkArg?.split('=')[1] ?? ''
// --check-mode=<spoken|summary> forces that reading mode, whatever the settings say.
const checkMode = process.argv.find((a) => a.startsWith('--check-mode='))?.split('=')[1] ?? ''
rmSync('editor/dist', { recursive: true, force: true })

const options = {
  entryPoints: { main: 'src/editor/main.tsx' },
  outdir: 'editor/dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  target: 'es2022',
  minify: !watch,
  sourcemap: false,
  jsx: 'automatic',
  legalComments: 'none',
  chunkNames: 'chunks/[name]-[hash]',
  assetNames: 'assets/[name]-[hash]',
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.wasm': 'binary' },
  external: ['orca', 'orca/*'],
  logLevel: 'info',
  define: {
    RA_SHOT_WAIT: String(shotWait),
    RA_AUTOPLAY_CHECK: String(autoplayCheck),
    RA_CHECK_BACKEND: JSON.stringify(checkBackend),
    RA_CHECK_MODE: JSON.stringify(checkMode)
  }
}

if (watch) {
  const { context } = await import('esbuild')
  const ctx = await context(options)
  await ctx.watch()
} else {
  await build(options)
}
