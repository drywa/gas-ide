// Pure snapshot logic, kept out of the MAIN-world injector so it can be tested without Monaco or a DOM.
import type { GasFile, Snapshot } from "./shared.ts"

export type ModelInfo = { uri: string; path: string; language: string; text: string }
/** One row of the "Project files" sidebar: `data-res-id`, `aria-label` and `aria-selected` of its `li[role=option]`. */
export type SidebarEntry = { id: string; name: string; selected: boolean }

/** Monaco URIs are `file:///editor-1/<res-id>.<ext>` (e.g. file_1.js for Code.gs), so the res-id is the base name. */
export const resIdOf = (path: string) => (path.split("/").pop() ?? "").replace(/\.[^.]*$/, "")

export const buildSnapshot = (models: ModelInfo[], sidebar: SidebarEntry[], editorUri?: string): Snapshot => {
  const names = new Map(sidebar.map(e => [e.id, e.name]))
  const warnings = sidebar.length ? [] : ["project file list not found in the page; using Monaco model names"]
  const files = models.map(({ uri, path, language, text }): GasFile => {
    const id = resIdOf(path)
    const name = names.get(id)
    if (!name && sidebar.length) warnings.push(`no project file for model ${uri}`)
    return { id, name: name || path.split("/").pop() || uri, uri, language, text }
  })
  const dupes = files.map(f => f.name).filter((n, i, all) => all.indexOf(n) !== i)
  if (dupes.length) warnings.push(`duplicate file names (later ones overwrite earlier ones): ${dupes.join(", ")}`)

  const selectedId = sidebar.find(e => e.selected)?.id
  const selected = files.find(f => f.id === selectedId)?.uri
  if (editorUri && selected && editorUri !== selected) warnings.push(`editor shows ${editorUri} but the sidebar selects ${selected}`)
  return { files, active: editorUri ?? selected, warnings }
}

export const isScript = ({ language }: GasFile) => language !== "html" && language !== "json"

/** Monaco language id -> the extension oxfmt picks its parser by. */
export const formatExtensions: Record<string, string> = { javascript: "js", html: "html", json: "json" }

/** The file to format is the one open in the editor; there's no stand-in, so an unsupported active file is skipped. */
export const formatTarget = ({ files, active }: Snapshot) => {
  const file = files.find(f => f.uri === active)
  if (!file) return { skipped: "no active file in the editor" }
  if (!formatExtensions[file.language]) return { skipped: `active file ${file.name} is ${file.language}, which isn't formatted` }
  return { file }
}
