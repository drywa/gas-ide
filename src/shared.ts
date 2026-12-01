import type { Diagnostic } from "@tsrs/wasm"

/** Events between the MAIN-world injector and the isolated content script (same document, different worlds). */
export const REQUEST_EVENT = "gas-tool:request"
export const SNAPSHOT_EVENT = "gas-tool:snapshot"

/** `id` is the sidebar's data-res-id (file_1); `name` is the real file name (Code.gs) when the sidebar was found. */
export type GasFile = { id: string; name: string; uri: string; language: string; text: string }
export type Snapshot = { files: GasFile[]; active?: string; warnings: string[] }

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: string }

export type CheckResult = {
  exitCode: number
  diagnostics: Diagnostic[]
  stderr: string
  cold: boolean
  wasmMB: number
  typesKB: number
  memoryMB: number
  /** Load timings are only present on the cold run. */
  ms: { fetchWasm?: number; compileWasm?: number; fetchTypes?: number; check: number }
}

/** `loadMs` is the time to get the formatter ready (wasm fetch + compile + instantiate on first use, ~0 after). */
export type FormatResult = { ms: number; loadMs: number; changed: boolean; patch: string; output: string }

export type Report =
  | { check: Outcome<CheckResult>; format: Outcome<FormatResult> | { skipped: string } }
  | { error: string }

/** A worker request/response envelope. */
export type Envelope<T> = { id: number; payload: T }

export const errorText = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e))
export const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits

export const timed = async <T>(fn: () => T | Promise<T>) => {
  const start = performance.now()
  const value = await fn()
  return [value, round(performance.now() - start)] as const
}
