declare module '*.css'

declare module '@pierre/highlights/highlights.wasm' {
  const bytes: Uint8Array<ArrayBuffer>
  export default bytes
}
