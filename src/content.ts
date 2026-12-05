// Isolated world: bridges the MAIN-world injector to the service worker. Type-checks the project and hands the
// problems to the injector as markers (the run command, and live checks), formats the active file for the injector to
// apply (the format command, and format on save), and shows the outcomes on the editor toolbar, which also has the
// buttons and settings for all of it, so nothing needs a shortcut. With the debug setting it logs the details to the
// page console.
import type { Diagnostic } from "@tsrs/wasm";
import { pathOf } from "./check.ts";
import { isChecked, toMarkers } from "./markers.ts";
import { extensionConfig, setExtension, type Values } from "./settings.ts";
import {
  APPLY_EVENT,
  CHECK_EVENT,
  COMMAND_EVENT,
  MARKERS_EVENT,
  NEXT_PROBLEM_EVENT,
  NOTICE_EVENT,
  READY_EVENT,
  REQUEST_EVENT,
  SAVE_EVENT,
  SETTINGS_EVENT,
  SNAPSHOT_EVENT,
  errorText,
  round,
  type Apply,
  type CheckResult,
  type Edit,
  type EditorCommand,
  type FormatResult,
  type GasFile,
  type Job,
  type Outcome,
  type Query,
  type Snapshot,
  type TabMessage,
} from "./shared.ts";
import type { Command } from "./shortcuts.ts";
import { formatTarget } from "./snapshot.ts";
import {
  describeError,
  formatNotice,
  nextOnClick,
  problemsText,
  summarize,
  type CheckStatus,
  type FormatOutcome,
  type Notice,
} from "./status.ts";
import { mountToolbar, type Toolbar, type ToolbarActions } from "./ui.ts";

const tag = "[gas-ide]";
/** A cold check of a large project takes seconds; one that takes this long won't answer. */
const CHECK_TIMEOUT_MS = 60_000;

const dispatch = (type: string, detail: unknown) =>
  document.dispatchEvent(
    new CustomEvent(type, { detail: JSON.stringify(detail) }),
  );

const send = <T>(job: Job): Promise<T> =>
  chrome.runtime.sendMessage({ target: "background", job });

/** Async, so a dead extension context (gas-ide reloaded under the tab) rejects rather than throws; so does a failure. */
const ask = async <T = void>(query: Query): Promise<T> => {
  const answer = await chrome.runtime.sendMessage({
    target: "background",
    query,
  });
  if (answer?.ok === false) throw new Error(answer.error);
  return answer;
};

/** `promise`, or a rejection after `ms`, so a worker that never answers can't leave a check running for good. */
const within = <T>(ms: number, promise: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer in ${ms / 1000} s`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// The injector decides on Ctrl+S synchronously, so it keeps its own copy of the settings.
let config = extensionConfig({});
const debug = (...args: unknown[]) => config.debug && console.log(tag, ...args);

// What the toolbar and the popup show. `ready`: Monaco is in this frame; `loaded`: the settings have been read.
let status: CheckStatus = { running: false };
let notice: Notice | undefined;
let noticed = 0;
let commands: Command[] = [];
let toolbar: Toolbar | undefined;
let ready = false;
let loaded = false;

/** How long the popup shows the last notice, which by then is about something long gone. */
const NOTICE_MS = 15_000;

const render = () => toolbar?.render({ status, config, commands });
const setStatus = (next: Partial<CheckStatus>) => {
  status = { ...status, ...next };
  render();
};
const notify = (next?: Notice) => {
  if (!next) return;
  notice = next;
  noticed = Date.now();
  toolbar?.notify(next);
};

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
/** The user asked for a check (live ones aren't), so its result is told once it's in. */
let announce = false;

/** Tells the result of the check the user asked for, unless another run is due, which then has the last word. */
const told = (next: Notice) => {
  if (again) return;
  if (announce) notify(next);
  announce = false;
};
const failed = (error: string) => {
  setStatus({ error });
  told({ text: `Type-check failed: ${describeError(error)}`, error: true });
};

const checkOnce = async () => {
  const snapshot = requestSnapshot();
  if (!snapshot) return void (announce = false);
  if (!snapshot.files.some(isChecked))
    return told({
      text: "Nothing to type-check: there are no .gs or .html files",
    });
  setStatus({ running: true });
  const start = performance.now();
  const result = await within(
    CHECK_TIMEOUT_MS,
    send<Outcome<CheckResult>>({ type: "check", files: snapshot.files }),
  );
  if (!result.ok) {
    console.error(`${tag} tsrs failed`, result.error);
    return failed(result.error);
  }
  const { files, unmapped } = toMarkers(
    snapshot.files,
    result.value.diagnostics,
  );
  dispatch(MARKERS_EVENT, files);
  warnUnmapped(unmapped);
  if (config.debug) log(snapshot, result.value, performance.now() - start);
  const problems = summarize(snapshot.files, files, unmapped.length);
  setStatus({ problems, error: undefined });
  told({ text: problemsText(problems) });
};

/**
 * Type-checks the project and shows the problems in the editor. One check at a time: a request during one makes it
 * run once more afterwards, on a fresh snapshot, so the last edits are always checked and never more than once.
 */
const check = async (manual = false) => {
  announce ||= manual;
  if (checking) return void (again = true);
  checking = true;
  try {
    do {
      again = false;
      try {
        await checkOnce();
      } catch (e) {
        // Also "Extension context invalidated", after gas-ide is updated or reloaded under an open tab.
        console.error(tag, e);
        failed(errorText(e));
      }
    } while (again);
  } finally {
    checking = false;
    setStatus({ running: false });
  }
};

document.addEventListener(CHECK_EVENT, () => void check());

type Formatted = { outcome: FormatOutcome; edits: Edit[]; output?: string };

/** Formats `file` with oxfmt. Every failure is caught: a held-back save goes ahead whatever happens here. */
const oxfmt = async (file: GasFile, save?: number): Promise<Formatted> => {
  try {
    const result = await send<Outcome<FormatResult>>({ type: "format", file });
    if (!result.ok) {
      console.error(
        `${tag} oxfmt failed${save ? ", saving as is" : ""}`,
        result.error,
      );
      return { outcome: { kind: "failed", error: result.error }, edits: [] };
    }
    const { ms, loadMs, changed, edits, output } = result.value;
    debug(
      `oxfmt ${file.name} ${ms} ms${loadMs >= 1 ? ` (+${loadMs} ms load)` : ""}, ${changed ? "formatted" : "unchanged"}`,
    );
    const kind = changed ? "formatted" : "unchanged";
    return { outcome: { kind, name: file.name }, edits, output };
  } catch (e) {
    // Also "Extension context invalidated", after gas-ide is updated or reloaded under an open tab.
    console.error(tag, e);
    return { outcome: { kind: "failed", error: errorText(e) }, edits: [] };
  }
};

/**
 * Formats the active file and hands the edits to the injector. With `save` (a held-back Ctrl+S) the injector saves
 * afterwards, so this always answers. The outcome is told first: if the edits can't go in after all, the injector
 * tells that, which then replaces it.
 */
const formatActive = async (snapshot: Snapshot, save?: number) => {
  const { file, skipped = "" } = formatTarget(snapshot);
  if (!file) debug(`format skipped: ${skipped}`);
  const { outcome, edits, output }: Formatted = file
    ? await oxfmt(file, save)
    : { outcome: { kind: "skipped", reason: skipped }, edits: [] };
  try {
    notify(formatNotice(outcome, save !== undefined));
  } finally {
    dispatch(APPLY_EVENT, {
      save,
      uri: file?.uri,
      text: file?.text,
      output,
      edits,
    } satisfies Apply);
  }
};

let formatting = false;
/** The format command and button: one at a time, since a second run's edits would be for the text before the first's. */
const format = async (snapshot?: Snapshot | null) => {
  if (formatting) return;
  snapshot ??= requestSnapshot();
  if (!snapshot) return;
  formatting = true;
  try {
    await formatActive(snapshot);
  } finally {
    formatting = false;
  }
};

document.addEventListener(SAVE_EVENT, (e) => {
  const { id } = JSON.parse((e as CustomEvent<string>).detail);
  const snapshot = requestSnapshot();
  if (snapshot) formatActive(snapshot, id);
  else dispatch(APPLY_EVENT, { save: id, edits: [] } satisfies Apply);
});

chrome.runtime.onMessage.addListener(
  (message: TabMessage | undefined, _sender, sendResponse) => {
    // Every frame gets the message; only the one with Monaco answers.
    if (message?.type === "status") {
      const recent = Date.now() - noticed < NOTICE_MS;
      return void (
        ready && sendResponse({ status, notice: recent ? notice : undefined })
      );
    }
    if (message?.type !== "run" && message?.type !== "format") return;
    const snapshot = requestSnapshot();
    if (!snapshot) return;
    sendResponse({ frame: location.href, models: snapshot.files.length });
    if (message.type === "format") void format(snapshot);
    else void check(true);
  },
);

const loadCommands = async () => {
  try {
    const answer = await ask<unknown>("commands");
    if (!Array.isArray(answer)) throw answer;
    commands = answer;
    render();
  } catch (e) {
    debug("couldn't read the keyboard shortcuts", e);
  }
};

const open = (query: "settings" | "shortcuts") =>
  ask(query).catch((e) =>
    notify({ text: describeError(errorText(e)), error: true }),
  );

const actions: ToolbarActions = {
  check: () => void check(true),
  format: () => void format(),
  badge: () =>
    nextOnClick(status) ? dispatch(NEXT_PROBLEM_EVENT, null) : void check(true),
  set: (id, value) =>
    void setExtension(id, value).catch((e) =>
      notify({
        text: `Not saved: ${describeError(errorText(e))}`,
        error: true,
      }),
    ),
  settings: () => void open("settings"),
  shortcuts: () => void open("shortcuts"),
  menuOpened: () => void loadCommands(),
};

const INTRO =
  "gas-ide: the type-check's problems, Check and Format are down here; ⋯ has the settings and keyboard shortcuts. " +
  "gas-ide's commands are in the editor's right-click menu too.";

/** Once per browser profile, says what the toolbar is. */
const introduce = async () => {
  try {
    const { introduced } = await chrome.storage.local.get("introduced");
    if (introduced) return;
    toolbar?.notify({ text: INTRO }, 15_000);
    await chrome.storage.local.set({ introduced: true });
  } catch (e) {
    debug("couldn't tell what the toolbar is", e);
  }
};

/** The toolbar is up while Monaco is in this frame and the setting is on. */
const syncToolbar = () => {
  if (ready && loaded && config.toolbar && !toolbar) {
    toolbar = mountToolbar(actions);
    void loadCommands();
    void introduce();
  } else if (!config.toolbar && toolbar) {
    toolbar.remove();
    toolbar = undefined;
  }
  render();
};

document.addEventListener(READY_EVENT, () => {
  ready = true;
  syncToolbar();
});

document.addEventListener(COMMAND_EVENT, (e) => {
  const { command }: { command: EditorCommand } = JSON.parse(
    (e as CustomEvent<string>).detail,
  );
  if (command === "run") void check(true);
  else if (command === "format") void format();
  else if (toolbar) toolbar.openMenu();
  else void open("settings");
});

document.addEventListener(NOTICE_EVENT, (e) =>
  notify(JSON.parse((e as CustomEvent<string>).detail)),
);

const pushSettings = (values: unknown) => {
  config = extensionConfig((values ?? {}) as Values);
  loaded = true;
  dispatch(SETTINGS_EVENT, config);
  syncToolbar();
};
chrome.storage.sync
  .get("extension")
  .then(({ extension }) => pushSettings(extension))
  .catch((e) => console.error(tag, e));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.extension)
    pushSettings(changes.extension.newValue);
});
