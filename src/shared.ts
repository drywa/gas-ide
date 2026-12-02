import type { Diagnostic } from "@tsrs/wasm";
import type { TypescriptConfig } from "./settings-typescript.ts";

/** Events between the MAIN-world injector and the isolated content script (same document, different worlds). */
export const REQUEST_EVENT = "gas-ide:request";
export const SNAPSHOT_EVENT = "gas-ide:snapshot";
/** content -> injector: the extension settings the page side needs (`extensionConfig`). */
export const SETTINGS_EVENT = "gas-ide:settings";
/** injector -> content: Ctrl+S was held back to format first; `{ id }`. */
export const SAVE_EVENT = "gas-ide:save";
/** content -> injector: `Apply`, the edits to make and, for a held-back save, its id to let it go ahead. */
export const APPLY_EVENT = "gas-ide:apply";
/** injector -> content: a file changed and the live-check delay is over; type-check the project. */
export const CHECK_EVENT = "gas-ide:check";
/** content -> injector: `FileMarkers[]`, the problems to show in each checked file. */
export const MARKERS_EVENT = "gas-ide:markers";

/** `id` is the sidebar's data-res-id (file_1); `name` is the real file name (Code.gs) when the sidebar was found. */
export type GasFile = {
  id: string;
  name: string;
  uri: string;
  language: string;
  text: string;
  /** The model's version id when the snapshot was taken, so results for a file edited since can be told apart. */
  version?: number;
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

/** Replace `length` UTF-16 code units at `offset` of the original text with `text`. */
export type Edit = { offset: number; length: number; text: string };
export type Apply = {
  save?: number;
  uri?: string;
  text?: string;
  edits: Edit[];
};

/** `loadMs` is the time to get the formatter ready (wasm fetch + compile + instantiate on first use, ~0 after). */
export type FormatResult = {
  ms: number;
  loadMs: number;
  changed: boolean;
  patch: string;
  output: string;
  /** What turns the original text into `output`, line by line, so the editor keeps cursors and markers in place. */
  edits: Edit[];
};

export type CheckRequest = { files: GasFile[]; config: TypescriptConfig };
export type FormatRequest = { file: GasFile; config: Record<string, unknown> };

/** What content asks the background for; the background adds the resolved `Configs` and hands it to the offscreen document. */
export type Job =
  | { type: "check"; files: GasFile[] }
  | { type: "format"; file: GasFile };
export type Configs = {
  oxfmt: Record<string, unknown>;
  typescript: TypescriptConfig;
};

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
