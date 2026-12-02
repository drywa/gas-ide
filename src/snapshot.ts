// Pure snapshot logic, kept out of the MAIN-world injector so it can be tested without Monaco or a DOM.
import type { GasFile, Snapshot } from "./shared.ts"

export type ModelInfo = { uri: string; path: string; language: string; text: string; version?: number }
/** One row of the "Project files" sidebar: `data-res-id`, `aria-label` and `aria-selected` of its `li[role=option]`. */
export type SidebarEntry = { id: string; name: string; selected: boolean }

const baseOf = (path: string) => path.split("/").pop() ?? ""

/** Monaco URIs are `file:///editor-1/<res-id>.<ext>` (e.g. file_1.js for Code.gs), so the res-id is the base name. */
export const resIdOf = (path: string) => baseOf(path).replace(/\.[^.]*$/, "")

/** Model base name (file_1.js, what Monaco's own widgets show) -> real name, for the models the sidebar lists. */
export const displayNames = (paths: string[], sidebar: SidebarEntry[]) => {
  const names = new Map(sidebar.map(e => [e.id, e.name]))
  return new Map(paths.flatMap(path => {
    const name = names.get(resIdOf(path))
    return name ? [[baseOf(path), name] as const] : []
  }))
}

/**
 * A Monaco widget label that starts with a model's base name or path (`file_1.js`, `file_1.js(3, 5): `,
 * `/editor-1/file_1.js`) with the real name instead; other labels are returned as they are.
 */
export const relabel = (label: string, names: Map<string, string>) =>
  label.replace(/^(?:[^(]*\/)?([^(/]+)/, (all, base: string) => names.get(base) ?? all)

/** The folders of the models' paths (/editor-1): the page's own, not the project's. */
export const modelFolders = (paths: string[]) => new Set(paths.map(p => p.slice(0, p.lastIndexOf("/"))))

/** A Monaco widget's folder label, empty if it's a model folder; on Windows Monaco shows it with backslashes. */
export const hideFolder = (label: string, folders: Set<string>) => (folders.has(label.replaceAll("\\", "/")) ? "" : label)

export const buildSnapshot = (models: ModelInfo[], sidebar: SidebarEntry[], editorUri?: string): Snapshot => {
  const names = new Map(sidebar.map(e => [e.id, e.name]))
  const warnings = sidebar.length ? [] : ["project file list not found in the page; using Monaco model names"]
  const files = models.map(({ uri, path, language, text, version }): GasFile => {
    const id = resIdOf(path)
    const name = names.get(id)
    if (!name && sidebar.length) warnings.push(`no project file for model ${uri}`)
    return { id, name: name || baseOf(path) || uri, uri, language, text, version }
  })
  const dupes = files.map(f => f.name).filter((n, i, all) => all.indexOf(n) !== i)
  if (dupes.length) warnings.push(`duplicate file names (later ones overwrite earlier ones): ${dupes.join(", ")}`)

  const selectedId = sidebar.find(e => e.selected)?.id
  const selected = files.find(f => f.id === selectedId)?.uri
  if (editorUri && selected && editorUri !== selected) warnings.push(`editor shows ${editorUri} but the sidebar selects ${selected}`)
  return { files, active: editorUri ?? selected, warnings }
}

/** Monaco language id -> the extension oxfmt picks its parser by. */
export const formatExtensions: Record<string, string> = { javascript: "js", html: "html", json: "json" }

/** The file to format is the one open in the editor; there's no stand-in, so an unsupported active file is skipped. */
export const formatTarget = ({ files, active }: Snapshot) => {
  const file = files.find(f => f.uri === active)
  if (!file) return { skipped: "no active file in the editor" }
  if (!formatExtensions[file.language]) return { skipped: `active file ${file.name} is ${file.language}, which isn't formatted` }
  return { file }
}
