import { oxfmt, runFormat, type Format } from "./format.ts"
import type { Envelope, GasFile } from "./shared.ts"

// Loaded on first use; a failed load is retried on the next request instead of being cached.
let oxfmtLoad: Promise<Format> | undefined
const loadOxfmt = () =>
  (oxfmtLoad ??= WebAssembly.compileStreaming(fetch("oxfmt.wasm"))
    .then(oxfmt)
    .catch(e => ((oxfmtLoad = undefined), Promise.reject(e))))

addEventListener("message", async ({ data: { id, payload } }: MessageEvent<Envelope<GasFile>>) => {
  postMessage({ id, payload: await runFormat(payload, loadOxfmt) })
})
