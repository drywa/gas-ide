// Isolated world: bridges the MAIN-world injector to the service worker, logs the report to the page console, and
// formats the active file for the injector to apply (the format command, and format on save).
import { pathOf } from "./check.ts";
import { extensionConfig, type Values } from "./settings.ts";
import {
  APPLY_EVENT,
  REQUEST_EVENT,
  SAVE_EVENT,
  SETTINGS_EVENT,
  SNAPSHOT_EVENT,
  round,
  type Apply,
  type Edit,
  type FormatResult,
  type Job,
  type Outcome,
  type Report,
  type Snapshot,
} from "./shared.ts";
import { formatTarget } from "./snapshot.ts";

const tag = "[gaside]";

const dispatch = (type: string, detail: unknown) =>
  document.dispatchEvent(
    new CustomEvent(type, { detail: JSON.stringify(detail) }),
  );

const send = <T>(job: Job): Promise<T> =>
  chrome.runtime.sendMessage({ target: "background", job });

// The injector decides on Ctrl+S synchronously, so it keeps its own copy of the settings it needs.
const pushSettings = (values: unknown) =>
  dispatch(SETTINGS_EVENT, extensionConfig((values ?? {}) as Values));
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

const log = (snapshot: Snapshot, report: Report, roundTripMs: number) => {
  console.group(
    `${tag} ${snapshot.files.length} models, round trip ${round(roundTripMs)} ms`,
  );
  snapshot.warnings.forEach((w) => console.warn(tag, w));
  console.table(
    snapshot.files.map(({ id, name, uri, language, text }) => ({
      name,
      id,
      uri,
      language,
      chars: text.length,
      active: uri === snapshot.active,
    })),
  );

  if ("error" in report) {
    console.error(tag, report.error);
  } else {
    const { check, format } = report;
    if (check.ok) {
      const { diagnostics, ...stats } = check.value;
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
      console.log(
        `${tag} diagnostics JSON`,
        JSON.stringify(diagnostics, null, 2),
      );
    } else {
      console.error(`${tag} tsrs failed`, check.error);
    }
    if ("skipped" in format)
      console.log(`${tag} format skipped: ${format.skipped}`);
    else if (!format.ok) console.error(`${tag} oxfmt failed`, format.error);
    else {
      const { ms, loadMs, changed, patch, output } = format.value;
      console.log(
        `${tag} oxfmt ${ms} ms${loadMs >= 1 ? ` (+${loadMs} ms load)` : ""}, ${changed ? "changed" : "unchanged"}\n${patch}`,
      );
      console.groupCollapsed(`${tag} oxfmt output`);
      console.log(output);
      console.groupEnd();
    }
  }
  console.groupEnd();
};

const run = async (snapshot: Snapshot) => {
  const start = performance.now();
  const report = await send<Report>({ type: "run", snapshot });
  log(snapshot, report, performance.now() - start);
};

/**
 * Formats the active file and hands the edits to the injector. With `save` (a held-back Ctrl+S) the injector saves
 * afterwards whatever happened here, so every failure is caught: the file is then saved as it is.
 */
const formatActive = async (snapshot: Snapshot, save?: number) => {
  const { file, skipped } = formatTarget(snapshot);
  let edits: Edit[] = [];
  try {
    if (!file) console.log(`${tag} format skipped: ${skipped}`);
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
        console.log(
          `${tag} oxfmt ${file.name} ${ms} ms${loadMs >= 1 ? ` (+${loadMs} ms load)` : ""}, ${changed ? "formatted" : "unchanged"}`,
        );
      }
    }
  } catch (e) {
    // Also "Extension context invalidated", after gaside is updated or reloaded under an open tab.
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
  else run(snapshot).catch((e) => console.error(tag, e));
});
