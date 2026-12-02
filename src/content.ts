// Isolated world: bridges the MAIN-world injector to the service worker. Type-checks the project and hands the
// problems to the injector as markers (the run command, and live checks), formats the active file for the injector to
// apply (the format command, and format on save), and with the debug setting logs the details to the page console.
import type { Diagnostic } from "@tsrs/wasm";
import { pathOf } from "./check.ts";
import { isChecked, toMarkers } from "./markers.ts";
import { extensionConfig, type Values } from "./settings.ts";
import {
  APPLY_EVENT,
  CHECK_EVENT,
  MARKERS_EVENT,
  REQUEST_EVENT,
  SAVE_EVENT,
  SETTINGS_EVENT,
  SNAPSHOT_EVENT,
  round,
  type Apply,
  type CheckResult,
  type Edit,
  type FormatResult,
  type Job,
  type Outcome,
  type Snapshot,
} from "./shared.ts";
import { formatTarget } from "./snapshot.ts";

const tag = "[gas-ide]";

const dispatch = (type: string, detail: unknown) =>
  document.dispatchEvent(
    new CustomEvent(type, { detail: JSON.stringify(detail) }),
  );

const send = <T>(job: Job): Promise<T> =>
  chrome.runtime.sendMessage({ target: "background", job });

// The injector decides on Ctrl+S synchronously, so it keeps its own copy of the settings.
let config = extensionConfig({});
const pushSettings = (values: unknown) => {
  config = extensionConfig((values ?? {}) as Values);
  dispatch(SETTINGS_EVENT, config);
};
const debug = (...args: unknown[]) => config.debug && console.log(tag, ...args);
chrome.storage.sync
  .get("extension")
  .then(({ extension }) => pushSettings(extension))
  .catch((e) => console.error(tag, e));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.extension)
    pushSettings(changes.extension.newValue);
});

// dispatchEvent runs listeners synchronously, so the injector has answered by the time it returns.
const requestSnapshot = () => {
  let snapshot: Snapshot | null = null;
  const onSnapshot = (e: Event) =>
    (snapshot = JSON.parse((e as CustomEvent<string>).detail));
  document.addEventListener(SNAPSHOT_EVENT, onSnapshot, { once: true });
  document.dispatchEvent(new CustomEvent(REQUEST_EVENT));
  document.removeEventListener(SNAPSHOT_EVENT, onSnapshot);
  return snapshot as Snapshot | null;
};

const log = (
  snapshot: Snapshot,
  { diagnostics, ...stats }: CheckResult,
  roundTripMs: number,
) => {
  console.group(
    `${tag} type-check: ${snapshot.files.length} models, round trip ${round(roundTripMs)} ms`,
  );
  snapshot.warnings.forEach((w) => console.warn(tag, w));
  console.table(
    snapshot.files.map(({ id, name, uri, language, text, version }) => ({
      name,
      id,
      uri,
      language,
      version,
      chars: text.length,
      active: uri === snapshot.active,
    })),
  );
  const names = new Map(snapshot.files.map((f) => [pathOf(f), f.name]));
  console.log(`${tag} tsrs`, stats);
  console.table(
    diagnostics.map((d) => ({
      file: names.get(d.fileName ?? "") ?? d.fileName,
      line: (d.startPosition?.line ?? -1) + 1,
      col: (d.startPosition?.character ?? -1) + 1,
      code: d.code,
      message: d.text,
    })),
  );
  console.log(`${tag} diagnostics JSON`, JSON.stringify(diagnostics, null, 2));
  console.groupEnd();
};

/** Problems outside the project's files (a broken tsconfig from the settings) have no place in the editor. */
const warnUnmapped = (unmapped: Diagnostic[]) =>
  unmapped.forEach((d) =>
    console.warn(tag, [`TS${d.code}`, d.fileName, d.text].filter(Boolean).join(" ")),
  );

let checking = false;
let again = false;

/**
 * Type-checks the project and shows the problems in the editor. One check at a time: a request during one makes it
 * run once more afterwards, on a fresh snapshot, so the last edits are always checked and never more than once.
 */
const check = async () => {
  if (checking) return void (again = true);
  checking = true;
  try {
    do {
      again = false;
      const snapshot = requestSnapshot();
      if (!snapshot?.files.some(isChecked)) return;
      const start = performance.now();
      const result = await send<Outcome<CheckResult>>({
        type: "check",
        files: snapshot.files,
      });
      if (!result.ok) {
        console.error(`${tag} tsrs failed`, result.error);
        continue;
      }
      const { files, unmapped } = toMarkers(
        snapshot.files,
        result.value.diagnostics,
      );
      dispatch(MARKERS_EVENT, files);
      warnUnmapped(unmapped);
      if (config.debug) log(snapshot, result.value, performance.now() - start);
    } while (again);
  } catch (e) {
    // Also "Extension context invalidated", after gas-ide is updated or reloaded under an open tab.
    console.error(tag, e);
  } finally {
    checking = false;
  }
};

document.addEventListener(CHECK_EVENT, () => void check());

/**
 * Formats the active file and hands the edits to the injector. With `save` (a held-back Ctrl+S) the injector saves
 * afterwards whatever happened here, so every failure is caught: the file is then saved as it is.
 */
const formatActive = async (snapshot: Snapshot, save?: number) => {
  const { file, skipped } = formatTarget(snapshot);
  let edits: Edit[] = [];
  try {
    if (!file) debug(`format skipped: ${skipped}`);
    else {
      const result = await send<Outcome<FormatResult>>({
        type: "format",
        file,
      });
      if (!result.ok)
        console.error(
          `${tag} oxfmt failed${save ? ", saving as is" : ""}`,
          result.error,
        );
      else {
        const { ms, loadMs, changed } = result.value;
        edits = result.value.edits;
        debug(
          `oxfmt ${file.name} ${ms} ms${loadMs >= 1 ? ` (+${loadMs} ms load)` : ""}, ${changed ? "formatted" : "unchanged"}`,
        );
      }
    }
  } catch (e) {
    // Also "Extension context invalidated", after gas-ide is updated or reloaded under an open tab.
    console.error(tag, e);
  }
  dispatch(APPLY_EVENT, {
    save,
    uri: file?.uri,
    text: file?.text,
    edits,
  } satisfies Apply);
};

document.addEventListener(SAVE_EVENT, (e) => {
  const { id } = JSON.parse((e as CustomEvent<string>).detail);
  const snapshot = requestSnapshot();
  if (snapshot) formatActive(snapshot, id);
  else dispatch(APPLY_EVENT, { save: id, edits: [] } satisfies Apply);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "run" && message?.type !== "format") return;
  // Every frame gets the message; only the one with Monaco answers.
  const snapshot = requestSnapshot();
  if (!snapshot) return;
  sendResponse({ frame: location.href, models: snapshot.files.length });
  if (message.type === "format") formatActive(snapshot);
  else void check();
});
