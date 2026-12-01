import type { Diagnostic } from "@tsrs/wasm";

/** Events between the MAIN-world injector and the isolated content script (same document, different worlds). */
export const REQUEST_EVENT = "gaside:request";
export const SNAPSHOT_EVENT = "gaside:snapshot";

/** `id` is the sidebar's data-res-id (file_1); `name` is the real file name (Code.gs) when the sidebar was found. */
export type GasFile = {
  id: string;
  name: string;
  uri: string;
  language: string;
  text: string;
};
export type Snapshot = {
  files: GasFile[];
  active?: string;
  warnings: string[];
};

/** An HtmlService scriptlet (`<? ?>`, `<?= ?>`, `<?!= ?>`). Like Apps Script, it ends at the first `?>` (a lazy
 * `[\s\S]*?` could stretch past it to satisfy whatever follows in a larger pattern). */
export const SCRIPTLET = String.raw`<\?(?:[^?]|\?(?!>))*\?>`;

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: string };

/** One tsc program run. */
export type TscRun = {
  exitCode: number;
  stderr: string;
  memoryMB: number;
  ms: number;
};

export type CheckResult = {
  /** Both programs' diagnostics; `fileName` is /src/*.js for .gs files and /html/*.js for pages. */
  diagnostics: Diagnostic[];
  cold: boolean;
  wasmMB: number;
  typesKB: number;
  /** Only present on the cold run. */
  load?: { fetchWasm: number; compileWasm: number; fetchTypes: number };
  /** The .gs files, checked against the Apps Script server runtime. */
  scripts: TscRun;
  /** The pages' inline scripts, checked against the browser; absent when no page has one. */
  html?: TscRun;
};

/** `loadMs` is the time to get the formatter ready (wasm fetch + compile + instantiate on first use, ~0 after). */
export type FormatResult = {
  ms: number;
  loadMs: number;
  changed: boolean;
  patch: string;
  output: string;
};

export type Report =
  | {
      check: Outcome<CheckResult>;
      format: Outcome<FormatResult> | { skipped: string };
    }
  | { error: string };

/** A worker request/response envelope. */
export type Envelope<T> = { id: number; payload: T };

export const errorText = (e: unknown) =>
  e instanceof Error ? (e.stack ?? e.message) : String(e);
export const round = (n: number, digits = 1) =>
  Math.round(n * 10 ** digits) / 10 ** digits;

export const timed = async <T>(fn: () => T | Promise<T>) => {
  const start = performance.now();
  const value = await fn();
  return [value, round(performance.now() - start)] as const;
};
