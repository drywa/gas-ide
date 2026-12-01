import { tsc } from "@tsrs/wasm"
import { args, projectFiles } from "./check.ts"
import { errorText, round, type CheckResult, type Envelope, type GasFile, type Outcome } from "./shared.ts"

const timed = async <T>(fn: () => Promise<T>) => {
  const start = performance.now()
  const value = await fn()
  return [value, round(performance.now() - start)] as const
}

// Fetch and compile separately (instead of tsc's own loadModule) so cold-start time can be split and reported.
const loadWasm = async () => {
  const [bytes, fetchWasm] = await timed(() => fetch("tsrs.wasm").then(r => r.arrayBuffer()))
  const [module, compileWasm] = await timed(() => WebAssembly.compile(bytes))
  return { module, wasmMB: round(bytes.byteLength / 2 ** 20), ms: { fetchWasm, compileWasm } }
}

const loadTypes = async () => {
  const [text, fetchTypes] = await timed(() => fetch("gas-types.json").then(r => r.text()))
  return { files: JSON.parse(text) as Record<string, string>, typesKB: round(text.length / 2 ** 10), ms: { fetchTypes } }
}

let wasm: ReturnType<typeof loadWasm> | undefined
let types: ReturnType<typeof loadTypes> | undefined

const run = async (files: GasFile[]): Promise<CheckResult> => {
  const cold = !wasm
  wasm ??= loadWasm().catch(e => ((wasm = undefined), Promise.reject(e)))
  types ??= loadTypes().catch(e => ((types = undefined), Promise.reject(e)))
  const [w, t] = await Promise.all([wasm, types])
  const [result, check] = await timed(() =>
    tsc(args, { module: w.module, files: projectFiles(files, t.files), diagnostics: "json" }),
  )
  return {
    exitCode: result.exitCode,
    diagnostics: result.diagnostics ?? [],
    stderr: result.stderr,
    cold,
    wasmMB: w.wasmMB,
    typesKB: t.typesKB,
    memoryMB: round(result.memoryBytes / 2 ** 20),
    ms: cold ? { ...w.ms, ...t.ms, check } : { check },
  }
}

addEventListener("message", async ({ data: { id, payload } }: MessageEvent<Envelope<GasFile[]>>) => {
  const result: Outcome<CheckResult> = await run(payload).then(
    value => ({ ok: true, value }),
    e => ({ ok: false, error: errorText(e) }),
  )
  postMessage({ id, payload: result } satisfies Envelope<Outcome<CheckResult>>)
})
