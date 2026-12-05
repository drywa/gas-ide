// Settings schema shared by the options page and the code that applies it. Only the user's overrides are stored
// (chrome.storage.sync, one item per section), so changing a default here reaches everyone who hasn't touched it.

export type SectionId = "extension" | "oxfmt" | "typescript"
/** A section's stored overrides, keyed by `Field.id`. */
export type Values = Record<string, unknown>
export type Settings = Record<SectionId, Values>

export type Field = {
  /** Storage key within its section. */
  id: string
  /** The option's name in the tool's config. */
  key: string
  label?: string
  type: "boolean" | "number" | "string" | "enum" | "list" | "json"
  doc: string
  values?: readonly string[]
  /** The tool's own default, when it's a fixed value. */
  default?: unknown
  /** The tool's own default, when it depends on other options. */
  defaultText?: string
  /** What gas-ide passes when the user hasn't set it; takes the place of `default`. */
  preset?: unknown
  /** Shown before the first change: the option makes no sense (or breaks things) in gas-ide. */
  warning?: string
  min?: number
  max?: number
  /** The `id` of the boolean option whose object form this sub-option belongs to (oxfmt's jsdoc, sortImports...). */
  parent?: string
  /** Where a TypeScript option goes: both programs' compilerOptions (unset), one program's, watchOptions, or tsrs. */
  scope?: "gs" | "html" | "watch" | "tsrs"
}
/** `collapsed`: nothing in it is worth changing in gas-ide, so the options page folds it away. */
export type Group = { title: string; doc?: string; collapsed?: boolean; fields: Field[] }
export type Section = {
  id: SectionId
  title: string
  doc: string
  groups: Group[]
  /** The config the tool ends up with, shown on the options page. */
  preview?: (values: Values) => unknown
}

type Options = Partial<Omit<Field, "id" | "key" | "type" | "doc">>
const field =
  (type: Field["type"]) =>
  (key: string, doc: string, options: Options = {}): Field => ({ id: key, key, type, doc, ...options })

/** A boolean defaults to false unless given a `default` or a `defaultText`. */
export const bool = (key: string, doc: string, options: Options = {}) =>
  field("boolean")(key, doc, "defaultText" in options ? options : { default: false, ...options })
export const num = field("number")
export const str = field("string")
export const list = field("list")
export const json = field("json")
export const oneOf = (key: string, values: readonly string[], doc: string, options: Options = {}) =>
  field("enum")(key, doc, { values, ...options })

export const fieldsOf = (section: Section) => section.groups.flatMap(g => g.fields)
/** The value the tool gets: the user's, else gas-ide's preset, else the tool's default (undefined if conditional). */
export const effective = (f: Field, values: Values) => values[f.id] ?? f.preset ?? f.default
/** The options the user or gas-ide set, as `{ key: value }`; everything else is left to the tool. */
export const explicit = (fields: Field[], values: Values) =>
  Object.fromEntries(fields.flatMap(f => (values[f.id] ?? f.preset) === undefined ? [] : [[f.key, values[f.id] ?? f.preset]]))

const formatOnSave = bool(
  "formatOnSave",
  "Format the active file with oxfmt when you press Ctrl+S (⌘S on macOS), then save it. The formatting is one undo " +
    "step. If formatting fails or takes longer than 5 seconds, the file is saved as it is and gas-ide says why. To " +
    "format without saving, use the toolbar's Format button or the editor's right-click menu.",
  { label: "Format on save" },
)

const check = oneOf(
  "check",
  ["live", "manual"],
  "When to type-check the project. Problems are underlined in the editor and counted on the toolbar; hover one for " +
    "its message, and click the count (or press F8 / Shift+F8) to jump between them. live: shortly after you stop " +
    "typing, and on demand. manual: only on demand, with the toolbar's Check button, the editor's right-click menu or " +
    "the type-check shortcut.",
  { label: "Type-check", default: "live" },
)

const checkDelay = num(
  "checkDelay",
  "In live mode, how long to wait after the last keystroke before type-checking, in milliseconds. Each check " +
    "compiles the whole project, so a longer wait saves work on large projects.",
  { label: "Type-check delay", default: 500, min: 0, max: 10000 },
)

const toolbar = bool(
  "toolbar",
  "Show gas-ide's toolbar in the editor's bottom-right corner: the last type-check's problems (click for the next " +
    "one), Check and Format buttons, and a menu with the main settings and every keyboard shortcut. Hidden, the same " +
    "is in the popup of gas-ide's button in Chrome's toolbar.",
  { label: "Toolbar in the editor", default: true },
)

const debug = bool(
  "debug",
  "Log what gas-ide does to the page's developer console: the project files it read, type-check timings and " +
    "diagnostics, and formatting results. Errors are logged either way.",
  { label: "Log to the console" },
)

export const extension: Section = {
  id: "extension",
  title: "gas-ide",
  doc: "How gas-ide behaves in the Apps Script editor.",
  groups: [
    { title: "Editor", fields: [check, checkDelay, formatOnSave, toolbar] },
    { title: "Debugging", fields: [debug] },
  ],
}

export const extensionConfig = (values: Values) => ({
  formatOnSave: effective(formatOnSave, values) === true,
  check: effective(check, values) === "manual" ? ("manual" as const) : ("live" as const),
  checkDelay: Number(effective(checkDelay, values)),
  toolbar: effective(toolbar, values) === true,
  debug: effective(debug, values) === true,
})
export type ExtensionConfig = ReturnType<typeof extensionConfig>

const SECTIONS: SectionId[] = ["extension", "oxfmt", "typescript"]

export const loadSettings = async (): Promise<Settings> => {
  const stored = await chrome.storage.sync.get(SECTIONS)
  return Object.fromEntries(SECTIONS.map(id => [id, stored[id] ?? {}])) as Settings
}

export const saveSection = (id: SectionId, values: Values) => chrome.storage.sync.set({ [id]: values })

/** `values` with `f` set to `value`, or without it when that's what applies anyway: only overrides are stored. */
export const withValue = (values: Values, f: Field, value: unknown) => {
  const { [f.id]: _, ...rest } = values
  return value === undefined || JSON.stringify(value) === JSON.stringify(f.preset ?? f.default) ? rest : { ...rest, [f.id]: value }
}

let writing: Promise<unknown> = Promise.resolve()
/**
 * Changes one gas-ide setting, as the options page would; everything that reads the settings picks it up. One write
 * at a time, since each reads the section first: two quick toggles would otherwise lose one.
 */
export const setExtension = <K extends keyof ExtensionConfig>(id: K, value: ExtensionConfig[K]) => {
  const write = async () => {
    const f = fieldsOf(extension).find(f => f.id === id)!
    const { extension: values = {} } = await chrome.storage.sync.get("extension")
    await saveSection("extension", withValue(values as Values, f, value))
  }
  const written = writing.then(write, write)
  writing = written
  return written
}
