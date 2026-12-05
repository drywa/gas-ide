// MAIN world: the only context that can see the page's Monaco instance. Answers snapshot requests from the isolated
// content script synchronously, with JSON in the event detail (objects don't cross worlds reliably). Applies the
// formatting edits content sends back, and with format on save holds Ctrl+S back until they're in. Shows the
// type-check's problems as Monaco markers and, in live mode, asks content for a check after edits. Puts the real file
// names into Monaco's own widgets, which show the model names (file_1.js), lets them open other files, and turns
// Monaco's mouse hover back on so the problems' messages show. Adds gas-ide's commands to the editor (right-click
// menu, F1 and their keys), which content carries out.
import { isChecked, OWNER, type FileMarkers, type Marker } from "./markers.ts"
import type { ExtensionConfig } from "./settings.ts"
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
  type Apply,
  type EditorCommand,
} from "./shared.ts"
import { COMMAND_LABELS, EDITOR_KEYS } from "./shortcuts.ts"
import { buildSnapshot, displayNames, formatExtensions, hideFolder, modelFolders, relabel, resIdOf, type SidebarEntry } from "./snapshot.ts"
import type { Notice } from "./status.ts"

type Position = { lineNumber: number; column: number }
type Range = { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
type Operation = { range: Range; text: string }
type Uri = { path: string; toString(): string }
type Model = {
  uri: Uri
  getLanguageId(): string
  getValue(): string
  getVersionId(): number
  getPositionAt(offset: number): Position
  pushEditOperations(selections: [], operations: Operation[], cursor: () => null): unknown
  onDidChangeContent(listener: () => void): unknown
}
type Editor = {
  getModel(): Model | null
  executeEdits(source: string, operations: Operation[]): boolean
  pushUndoStop(): boolean
  setSelection(range: Range): void
  revealRangeInCenter(range: Range, scrollType?: number): void
  focus(): void
  getDomNode(): HTMLElement | null
  updateOptions(options: object): void
  onDidChangeConfiguration(listener: () => void): unknown
  addAction?(action: Action): { dispose(): void } | null
  getAction?(id: string): { run(): Promise<void> } | null
  onDidDispose?(listener: () => void): unknown
}
/** `keybindings` are Monaco's encoding: KeyMod flags | KeyCode. */
type Action = { id: string; label: string; keybindings?: number[]; contextMenuGroupId?: string; contextMenuOrder?: number; run(): void }
type MarkerData = Omit<Marker, "relatedInformation"> & { relatedInformation?: (Omit<NonNullable<Marker["relatedInformation"]>[number], "resource"> & { resource: Uri })[] }
type EditorOpener = { openCodeEditor(source: Editor, resource: Uri, at?: Range | Position): boolean | Promise<boolean> }
type Monaco = {
  editor: {
    getModels(): Model[]
    getEditors?(): Editor[]
    setModelMarkers?(model: Model, owner: string, markers: MarkerData[]): void
    onDidCreateModel?(listener: (model: Model) => void): unknown
    onDidCreateEditor?(listener: (editor: Editor) => void): unknown
    registerEditorOpener?(opener: EditorOpener): unknown
  }
  KeyMod?: { Alt: number; Shift: number }
  /** KeyK in newer Monaco, KEY_K in older. */
  KeyCode?: Record<string, number>
}

const SAVE_TIMEOUT_MS = 5000

const notify = (notice: Notice) => document.dispatchEvent(new CustomEvent(NOTICE_EVENT, { detail: JSON.stringify(notice) }))

const isMonaco = (value: unknown): value is Monaco =>
  typeof (value as Monaco | undefined)?.editor?.getModels === "function"

const findMonaco = () => {
  const w = window as unknown as Record<string, unknown>
  if (isMonaco(w.monaco)) return w.monaco
  for (const key of Object.keys(w)) {
    try {
      if (isMonaco(w[key])) return w[key]
    } catch {}
  }
}

const activeModel = (monaco: Monaco) => monaco.editor.getEditors?.().map(e => e.getModel()).find(Boolean)

// `role=option` skips the inner menu button, which carries the same data-res-id. Class names are obfuscated, so
// only the ARIA and data attributes are relied on.
const sidebarEntries = () => [...document.querySelectorAll<HTMLElement>('[role="option"][data-res-id]')]

const readSidebar = () =>
  sidebarEntries().map(
    (el): SidebarEntry => ({
      id: el.dataset.resId ?? "",
      name: el.getAttribute("aria-label") ?? "",
      selected: el.getAttribute("aria-selected") === "true",
    }),
  )

const snapshot = (monaco: Monaco) =>
  buildSnapshot(
    monaco.editor.getModels().map(m => ({
      uri: m.uri.toString(),
      path: m.uri.path,
      language: m.getLanguageId(),
      text: m.getValue(),
      version: m.getVersionId(),
    })),
    readSidebar(),
    activeModel(monaco)?.uri.toString(),
  )

document.addEventListener(REQUEST_EVENT, () => {
  const monaco = findMonaco()
  document.dispatchEvent(new CustomEvent(SNAPSHOT_EVENT, { detail: JSON.stringify(monaco ? snapshot(monaco) : null) }))
})

/** All edits at once and between undo stops, so the formatting is one undo step, like Monaco's own Format Document. */
const applyEdits = (monaco: Monaco, { uri, text, output, edits }: Apply) => {
  const model = monaco.editor.getModels().find(m => m.uri.toString() === uri)
  if (model && model.getValue() === output) return
  if (!model || model.getValue() !== text) {
    console.warn("[gas-ide] the file changed while it was being formatted, so the formatting wasn't applied")
    return notify({ text: "Not formatted: the file changed while it was being formatted. Format it again.", error: true })
  }
  const operations = edits.map(({ offset, length, text }) => {
    const start = model.getPositionAt(offset)
    const end = model.getPositionAt(offset + length)
    const range = { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column }
    return { range, text }
  })
  const editor = monaco.editor.getEditors?.().find(e => e.getModel() === model)
  if (!editor) return void model.pushEditOperations([], operations, () => null)
  editor.pushUndoStop()
  editor.executeEdits("gas-ide", operations)
  editor.pushUndoStop()
}

// The settings come from content, since the keydown below has to decide synchronously. Until they arrive, nothing
// happens on its own.
let config: ExtensionConfig = { formatOnSave: false, check: "manual", checkDelay: 500, toolbar: false, debug: false }
document.addEventListener(SETTINGS_EVENT, e => {
  const was = config.check
  config = JSON.parse((e as CustomEvent<string>).detail)
  if (config.check === "live" && was !== "live") {
    hook()
    schedule()
  }
})

let timer: ReturnType<typeof setTimeout> | undefined
/** In live mode, a check once the edits have stopped for `checkDelay`; content runs one at a time and catches up. */
const schedule = () => {
  if (config.check !== "live") return
  clearTimeout(timer)
  timer = setTimeout(() => document.dispatchEvent(new CustomEvent(CHECK_EVENT)), config.checkDelay)
}

/** What gas-ide last showed per model URI, with the text it was for, to put back when the page recreates the model. */
const shown = new Map<string, { text: string; markers: MarkerData[] }>()

const restore = (monaco: Monaco, model: Model) => {
  const last = shown.get(model.uri.toString())
  if (last && last.text === model.getValue()) monaco.editor.setModelMarkers?.(model, OWNER, last.markers)
}

// Where Monaco labels a file by its model's base name: the title of the F8 peek (and of other peeks), the file rows
// of the references peek, and the related-information links in the F8 peek and the hover. Monaco's own class names,
// which aren't obfuscated. A row's name is its highlighted label's span, which Monaco renders into again when the
// row is reused for another file; replacing the text of its parent would leave that span detached.
const WIDGETS = ".peekview-widget, .monaco-hover"
const LABELS = [
  ".peekview-title .filename",
  ".reference-file .monaco-highlighted-label",
  ".marker-widget a.filename",
  ".monaco-hover .marker-message a:not(.code-link)",
].join(", ")
// Where Monaco shows the model's folder (/editor-1) after the file name: the references peek's title and file rows.
// The title's slot holds other text in other peeks (F8's "1 of 3 problems"), so only model folders are hidden.
const FOLDERS = ".peekview-title .dirname, .reference-file .label-description"
const REWRITTEN = `${LABELS}, ${FOLDERS}`
/** The text last written per label, so a real name that looks like a model name (file_2.html) isn't renamed again. */
const renamed = new WeakMap<Element, string>()

/** Relabels the widgets as Monaco (re)renders them; the real names are read then, so renames are picked up. */
const renameInWidgets = (monaco: Monaco) =>
  new MutationObserver(records => {
    const labels = new Set<HTMLElement>()
    const collect = (root: Element) => {
      if (root.matches(REWRITTEN)) labels.add(root as HTMLElement)
      root.querySelectorAll<HTMLElement>(REWRITTEN).forEach(l => labels.add(l))
    }
    for (const { target, addedNodes } of records) {
      const widget = (target instanceof Element ? target : target.parentElement)?.closest(WIDGETS)
      if (widget) collect(widget)
      addedNodes.forEach(n => n instanceof Element && collect(n))
    }
    const stale = [...labels].filter(l => renamed.get(l) !== l.textContent)
    if (!stale.length) return
    const paths = monaco.editor.getModels().map(m => m.uri.path)
    const names = displayNames(paths, readSidebar())
    const folders = modelFolders(paths)
    for (const label of stale) {
      const was = label.textContent ?? ""
      const text = label.matches(FOLDERS) ? hideFolder(was, folders) : relabel(was, names)
      if (text !== was) label.textContent = text
      if (label.title) label.title = relabel(label.title, names)
      renamed.set(label, text)
    }
  }).observe(document.documentElement, { childList: true, subtree: true })

const OPEN_TIMEOUT_MS = 1500
/** monaco.editor.ScrollType.Immediate */
const IMMEDIATE = 1

const waitFor = <T>(get: () => T | undefined, ms: number) =>
  new Promise<T | undefined>(resolve => {
    const until = Date.now() + ms
    const poll = () => {
      const value = get()
      if (value || Date.now() > until) resolve(value)
      else setTimeout(poll, 50)
    }
    poll()
  })

const isVisible = (editor: Editor) => !!editor.getDomNode()?.getClientRects().length
const resIdIn = (editor: Editor) => {
  const model = editor.getModel()
  return model && resIdOf(model.uri.path)
}
/** A visible editor showing project file `id`, preferring `source`. By res-id, in case the page opens a new model. */
const editorFor = (monaco: Monaco, source: Editor, id: string) =>
  [source, ...(monaco.editor.getEditors?.() ?? [])].find(e => resIdIn(e) === id && isVisible(e))

/** What a real click on the entry would hit: its name, not the menu button inside it. */
const hitTarget = (entry: HTMLElement) => {
  entry.scrollIntoView({ block: "nearest" })
  const r = entry.getBoundingClientRect()
  const clientY = r.top + r.height / 2
  for (const clientX of [r.left + r.width / 4, r.left + r.width / 2]) {
    const hit = document.elementFromPoint(clientX, clientY)
    const control = hit?.closest('button, [role="button"], [aria-haspopup]')
    if (hit && entry.contains(hit) && !(control && control !== entry && entry.contains(control))) return { target: hit, clientX, clientY }
  }
  return { target: entry, clientX: r.left + r.width / 4, clientY }
}

/** Every event of a real left click, in order, since the page may pick the file on any of them. */
const press = (entry: HTMLElement) => {
  const { target, clientX, clientY } = hitTarget(entry)
  const send = (type: string) => {
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX, clientY, button: 0, buttons: type.endsWith("down") ? 1 : 0 }
    target.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }) : new MouseEvent(type, init))
  }
  for (const type of ["pointerover", "mouseover", "pointermove", "mousemove", "pointerdown", "mousedown"]) send(type)
  const focusable = target.closest<HTMLElement>("[tabindex]") ?? entry // what mousedown's default action focuses
  focusable.focus()
  for (const type of ["pointerup", "mouseup", "click"]) send(type)
}

const toRange = (at: Range | Position): Range =>
  "endLineNumber" in at ? at : { startLineNumber: at.lineNumber, startColumn: at.column, endLineNumber: at.lineNumber, endColumn: at.column }

/**
 * Go to Definition, F8 and related-information links into another file. Monaco only moves within the open model
 * itself and leaves other models to the page, which doesn't handle them; so the file is clicked in the sidebar, then
 * the cursor is put there. Handled only when `source` ends up showing it, since Monaco carries on in `source` (F8
 * shows the problem's peek in it).
 */
const openOtherFiles = (monaco: Monaco) =>
  monaco.editor.registerEditorOpener
    ? monaco.editor.registerEditorOpener({
        async openCodeEditor(source, resource, at) {
          const uri = resource.toString()
          if (source.getModel()?.uri.toString() === uri || !monaco.editor.getModels().some(m => m.uri.toString() === uri)) return false
          const id = resIdOf(resource.path)
          const entry = sidebarEntries().find(el => el.dataset.resId === id)
          if (!entry) return false
          press(entry)
          const editor = await waitFor(() => editorFor(monaco, source, id), OPEN_TIMEOUT_MS)
          if (!editor) {
            console.warn(`[gas-ide] clicked ${entry.getAttribute("aria-label")} in the sidebar, but the editor didn't switch to it`)
            return false
          }
          if (at) {
            const range = toRange(at)
            editor.setSelection(range)
            editor.revealRangeInCenter(range, IMMEDIATE)
          }
          editor.focus()
          return editor === source
        },
      })
    : console.warn("[gas-ide] this Monaco can't open other files, so Go to Definition stays within the file")

// The page turns Monaco's mouse hover off, so the markers' messages only show through Show Hover or F8. "on" is what
// newer Monaco takes (on/off/onKeyboardModifier) and is truthy for older ones, which take a boolean. Monaco ignores an
// update that changes nothing, so turning it back on after each change of the editor's options can't loop.
const HOVER = { hover: { enabled: "on" } }
const enableHover = (editor: Editor) => {
  editor.updateOptions(HOVER)
  editor.onDidChangeConfiguration(() => editor.updateOptions(HOVER))
}

const command = (command: EditorCommand) => () =>
  document.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: JSON.stringify({ command }) }))

/** Alt+Shift+`key` in Monaco's encoding, or none when this Monaco doesn't expose its key codes. */
const altShift = (monaco: Monaco, key: string) => {
  const code = monaco.KeyCode?.[`Key${key}`] ?? monaco.KeyCode?.[`KEY_${key}`]
  return monaco.KeyMod && code !== undefined ? [monaco.KeyMod.Alt | monaco.KeyMod.Shift | code] : []
}

/**
 * gas-ide's commands in the editor's right-click menu (where Monaco shows their keys) and F1, with their keys working
 * in the editor even if Chrome has none set for them. Chrome takes its own shortcuts before the page sees them, so a
 * key that's both runs once. Monaco keeps an editor's actions registered after it's gone, so they go with it.
 */
const addActions = (monaco: Monaco, editor: Editor) => {
  const actions: Action[] = [
    { id: "gas-ide.run", label: `gas-ide: ${COMMAND_LABELS.run}`, keybindings: altShift(monaco, EDITOR_KEYS.run), contextMenuGroupId: "gas-ide", contextMenuOrder: 1, run: command("run") },
    { id: "gas-ide.format", label: `gas-ide: ${COMMAND_LABELS.format}`, keybindings: altShift(monaco, EDITOR_KEYS.format), contextMenuGroupId: "gas-ide", contextMenuOrder: 2, run: command("format") },
    { id: "gas-ide.menu", label: "gas-ide: Settings and keyboard shortcuts", run: command("menu") },
  ]
  // Peeks' embedded editors have no addAction; their actions are their parent's.
  const added = editor.addAction ? actions.map(a => editor.addAction!(a)) : []
  editor.onDidDispose?.(() => added.forEach(d => d?.dispose()))
}

const inEditors = (monaco: Monaco) => {
  const editors = monaco.editor.getEditors?.() ?? []
  if (editors[0] && !editors[0].addAction) console.warn("[gas-ide] this Monaco can't add commands, so gas-ide's aren't in the right-click menu")
  editors.forEach(editor => {
    enableHover(editor)
    addActions(monaco, editor)
  })
  monaco.editor.onDidCreateEditor
    ? monaco.editor.onDidCreateEditor(editor => {
        enableHover(editor)
        // A new editor is announced from its constructor, before the standalone editor has what addAction needs.
        queueMicrotask(() => addActions(monaco, editor))
      })
    : console.warn("[gas-ide] this Monaco doesn't announce new editors, so hovering and gas-ide's commands may only work in the first one")
}

let hooked: Monaco | undefined
/** Watches the checked models for edits, relabels Monaco's widgets, opens other files and sets up the editors, once Monaco is there. */
const hook = () => {
  if (hooked) return hooked
  const monaco = findMonaco()
  if (!monaco?.editor.onDidCreateModel) return monaco
  hooked = monaco
  renameInWidgets(monaco)
  openOtherFiles(monaco)
  inEditors(monaco)
  const watch = (model: Model) => isChecked({ language: model.getLanguageId() }) && model.onDidChangeContent(schedule)
  monaco.editor.getModels().forEach(watch)
  monaco.editor.onDidCreateModel(model => {
    watch(model)
    restore(monaco, model)
    schedule()
  })
  schedule() // the project as it was opened
  document.dispatchEvent(new CustomEvent(READY_EVENT))
  return monaco
}

// Monaco loads after document_start, and nothing tells when; the page may also open a project long after (from its
// home page), so after a minute keep looking, less often.
let tries = 0
const poll = () => {
  hook()
  if (!hooked) setTimeout(poll, ++tries < 60 ? 1000 : 5000)
}
setTimeout(poll, 1000)

// The toolbar's problem count: F8 in the editor on screen, across files like F8 itself.
document.addEventListener(NEXT_PROBLEM_EVENT, () => {
  const editor = findMonaco()?.editor.getEditors?.().find(e => e.getModel() && isVisible(e))
  if (!editor) return
  editor.focus()
  void (editor.getAction?.("editor.action.marker.nextInFiles") ?? editor.getAction?.("editor.action.marker.next"))?.run()
})

document.addEventListener(MARKERS_EVENT, e => {
  const files: FileMarkers[] = JSON.parse((e as CustomEvent<string>).detail)
  const monaco = hook()
  if (!monaco?.editor.setModelMarkers) return console.warn("[gas-ide] this Monaco can't show markers")
  const models = new Map(monaco.editor.getModels().map(m => [m.uri.toString(), m]))
  for (const { uri, version, markers } of files) {
    const model = models.get(uri)
    // Edited since the snapshot: these positions are off, and in live mode a newer check is on its way.
    if (!model || (version !== undefined && model.getVersionId() !== version)) continue
    const data = markers.map(({ relatedInformation, ...m }) => ({
      ...m,
      relatedInformation: relatedInformation?.flatMap(r => {
        const resource = models.get(r.resource)?.uri
        return resource ? [{ ...r, resource }] : []
      }),
    }))
    monaco.editor.setModelMarkers(model, OWNER, data)
    shown.set(uri, { text: model.getValue(), markers: data })
  }
})

let held: { id: number; event: KeyboardEvent; target: EventTarget; timer: ReturnType<typeof setTimeout> } | undefined
let saves = 0

/** Lets the held-back save go ahead: the same keys again, untrusted, so the keydown listener lets it through. */
const release = (id: number) => {
  if (held?.id !== id) return
  const { event, target, timer } = held
  held = undefined
  clearTimeout(timer)
  const { key, code, keyCode, ctrlKey, metaKey } = event
  const again = new KeyboardEvent("keydown", { key, code, ctrlKey, metaKey, bubbles: true, cancelable: true, composed: true })
  // Monaco's keybindings read the legacy keyCode, which the constructor can't set.
  Object.defineProperties(again, { keyCode: { get: () => keyCode }, which: { get: () => keyCode } })
  const to = target instanceof Node && target.isConnected ? target : (document.activeElement ?? document)
  to.dispatchEvent(again)
}

const isSave = (e: KeyboardEvent) =>
  (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === "s" || e.keyCode === 83)

// A capture listener on window, added at document_start, runs before any of the page's own.
addEventListener(
  "keydown",
  e => {
    if (!config.formatOnSave || !e.isTrusted || !isSave(e)) return
    const monaco = findMonaco()
    const model = monaco && activeModel(monaco)
    if (!model || !formatExtensions[model.getLanguageId()]) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (held) return // a save is already waiting for its formatting
    const id = ++saves
    const timer = setTimeout(() => {
      console.warn(`[gas-ide] formatting took over ${SAVE_TIMEOUT_MS / 1000} s, saving without it`)
      notify({ text: `Formatting took over ${SAVE_TIMEOUT_MS / 1000} s, so the file was saved without it`, error: true })
      release(id)
    }, SAVE_TIMEOUT_MS)
    held = { id, event: e, target: e.composedPath()[0] ?? document, timer }
    document.dispatchEvent(new CustomEvent(SAVE_EVENT, { detail: JSON.stringify({ id }) }))
  },
  true,
)

document.addEventListener(APPLY_EVENT, e => {
  const apply: Apply = JSON.parse((e as CustomEvent<string>).detail)
  const { save, uri, edits } = apply
  // A save that timed out has gone ahead already; formatting the file now would leave it unsaved. Content told the
  // outcome just before, so this replaces it.
  if (save && held?.id !== save) {
    if (edits.length) notify({ text: "Formatting finished after the save went ahead, so it wasn't applied. Save again.", error: true })
    return
  }
  try {
    const monaco = findMonaco()
    if (monaco && uri && edits.length) applyEdits(monaco, apply)
  } finally {
    if (save) release(save)
  }
})
