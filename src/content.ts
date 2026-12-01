// Isolated world: bridges the MAIN-world injector to the service worker, and logs the report to the page console.
import { pathOf } from "./check.ts";
import {
  REQUEST_EVENT,
  SNAPSHOT_EVENT,
  round,
  type Report,
  type Snapshot,
} from "./shared.ts";

const tag = "[gaside]";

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
  const report: Report = await chrome.runtime.sendMessage({
    target: "background",
    snapshot,
  });
  log(snapshot, report, performance.now() - start);
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "run") return;
  // Every frame gets the message; only the one with Monaco answers.
  const snapshot = requestSnapshot();
  if (!snapshot) return;
  sendResponse({ frame: location.href, models: snapshot.files.length });
  run(snapshot).catch((e) => console.error(tag, e));
});
