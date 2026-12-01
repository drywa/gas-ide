import { tsc } from "@tsrs/wasm"
import { args, htmlArgs, isHtmlScript, projectFiles } from "./check.ts"
import type { TypescriptConfig } from "./settings-typescript.ts"
import { errorText, round, timed, type CheckRequest, type CheckResult, type Envelope, type Outcome } from "./shared.ts"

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

const runTsc = async (args: string[], files: Record<string, string>, module: WebAssembly.Module, { fast }: TypescriptConfig) => {
  const [r, ms] = await timed(() => tsc(args, { module, files, diagnostics: "json", env: fast ? { TSRS_FAST: "1" } : {} }))
  return { diagnostics: r.diagnostics ?? [], exitCode: r.exitCode, stderr: r.stderr, memoryMB: round(r.memoryBytes / 2 ** 20), ms }
}

// The two programs need different globals (Apps Script services vs DOM), so they're two runs; one after the other,
// since a tsc call keeps this worker busy anyway.
const run = async ({ files, config }: CheckRequest): Promise<CheckResult> => {
  const cold = !wasm
  wasm ??= loadWasm().catch(e => ((wasm = undefined), Promise.reject(e)))
  types ??= loadTypes().catch(e => ((types = undefined), Promise.reject(e)))
  const [w, t] = await Promise.all([wasm, types])
  const project = projectFiles(files, t.files, config)
  const { diagnostics, ...scripts } = await runTsc(args, project, w.module, config)
  const { diagnostics: htmlDiagnostics = [], ...html } = Object.keys(project).some(isHtmlScript)
    ? await runTsc(htmlArgs, project, w.module, config)
    : {}
  return {
    diagnostics: [...diagnostics, ...htmlDiagnostics],
    cold,
    wasmMB: w.wasmMB,
    typesKB: t.typesKB,
    ...(cold && { load: { ...w.ms, ...t.ms } }),
    scripts,
    ...("exitCode" in html && { html }),
  }
}

addEventListener("message", async ({ data: { id, payload } }: MessageEvent<Envelope<CheckRequest>>) => {
  const result: Outcome<CheckResult> = await run(payload).then(
    value => ({ ok: true, value }),
    e => ({ ok: false, error: errorText(e) }),
  )
  postMessage({ id, payload: result } satisfies Envelope<Outcome<CheckResult>>)
})
