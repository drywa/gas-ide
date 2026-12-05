// Options page: every section's fields rendered from the schema. Each change is saved to chrome.storage.sync right
// away, and only overrides are kept: a value set back to its default is removed.
import { h } from "./dom.ts"
import { oxfmt } from "./settings-oxfmt.ts"
import { typescript } from "./settings-typescript.ts"
import { effective, extension, fieldsOf, loadSettings, saveSection, type Field, type Section, type Settings } from "./settings.ts"
import { isMac, shortcutRows } from "./shortcuts.ts"

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!

const sections = [extension, oxfmt, typescript]
let settings: Settings
const rows = new Map<string, HTMLElement>()
const previews = new Map<string, HTMLElement>()

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const show = (v: unknown) =>
  typeof v === "string" ? v : Array.isArray(v) && v.length && v.every(i => typeof i === "string") ? v.join(", ") : JSON.stringify(v)
/** What applies when the user hasn't set it: gas-ide's preset, else the tool's default. */
const fallback = (f: Field) => f.preset ?? f.default
const defaultText = (section: Section, f: Field) => {
  const own = f.default !== undefined ? show(f.default) : f.defaultText
  if (f.preset === undefined || same(f.preset, f.default)) return `Default: ${own ?? "unset"}`
  return `Default: ${show(f.preset)}, set by gas-ide${own ? ` (${section.title}'s own default: ${own})` : ""}`
}

type Read = { value: unknown } | { error: string }
type Control = { el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; read(): Read }

const select = (id: string, options: [value: string, label: string][], selected: string, parse: (v: string) => unknown): Control => {
  const el = h("select", { id }, ...options.map(([value, label]) => h("option", { value, selected: value === selected }, label)))
  return { el, read: () => ({ value: parse(el.value) }) }
}

const control = (f: Field, value: unknown, id: string): Control => {
  const base = fallback(f)
  const unset: [string, string][] = base === undefined ? [["", `default (${f.defaultText ?? "unset"})`]] : []
  const text = (props: Partial<HTMLInputElement>, parse: (v: string) => Read): Control => {
    const el = h("input", { id, spellcheck: false, ...props })
    return { el, read: () => (el.value.trim() === "" ? { value: undefined } : parse(el.value.trim())) }
  }
  switch (f.type) {
    case "boolean": {
      if (base === undefined)
        return select(id, [...unset, ["true", "true"], ["false", "false"]], value === undefined ? "" : String(value), v =>
          v === "" ? undefined : v === "true",
        )
      const el = h("input", { id, type: "checkbox", checked: value === true })
      return { el, read: () => ({ value: el.checked }) }
    }
    case "enum": {
      const labels = (f.values ?? []).map((v): [string, string] => [v, v === base ? `${v} (default)` : v])
      return select(id, [...unset, ...labels], String(value ?? ""), v => (v === "" ? undefined : v))
    }
    case "number":
      return text({ type: "number", min: String(f.min ?? ""), max: String(f.max ?? ""), value: String(value ?? "") }, v => {
        const n = Number(v)
        if (!Number.isInteger(n)) return { error: "Must be a whole number." }
        if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max))
          return { error: `Must be between ${f.min ?? "-∞"} and ${f.max ?? "∞"}.` }
        return { value: n }
      })
    case "string":
      return text({ type: "text", value: String(value ?? ""), placeholder: f.defaultText ?? "" }, v => ({ value: v }))
    case "list":
      return text(
        { type: "text", value: Array.isArray(value) ? value.join(", ") : "", placeholder: f.defaultText ?? "comma separated" },
        v => {
          const items = v.split(/[\s,]+/).filter(Boolean)
          const known = f.values?.map(k => k.toLowerCase())
          const unknown = known ? items.filter(i => !known.includes(i.toLowerCase())) : []
          return unknown.length ? { error: `Not one of the known values: ${unknown.join(", ")}.` } : { value: items }
        },
      )
    case "json": {
      const el = h("textarea", { id, spellcheck: false, rows: 4, placeholder: f.defaultText ?? "", value: value === undefined ? "" : JSON.stringify(value, null, 2) })
      const read = (): Read => {
        if (el.value.trim() === "") return { value: undefined }
        try {
          const parsed = JSON.parse(el.value)
          return Array.isArray(f.default) && !Array.isArray(parsed) ? { error: "Must be a JSON array." } : { value: parsed }
        } catch (e) {
          return { error: `Not valid JSON: ${(e as Error).message}` }
        }
      }
      return { el, read }
    }
  }
}

const confirmChange = (f: Field) =>
  new Promise<boolean>(resolve => {
    const dialog = $<HTMLDialogElement>("#confirm")
    dialog.querySelector("code")!.textContent = f.parent ? f.id : f.key
    dialog.querySelector(".message")!.textContent = f.warning ?? ""
    dialog.returnValue = ""
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "change"), { once: true })
    dialog.showModal()
  })

let statusTimer: ReturnType<typeof setTimeout> | undefined
const status = (text: string, error = false) => {
  const el = $<HTMLOutputElement>("#status")
  Object.assign(el, { textContent: text, className: error ? "error" : "" })
  clearTimeout(statusTimer)
  if (!error) statusTimer = setTimeout(() => (el.textContent = ""), 1500)
}

/** Updated before the write, so the change event it causes finds nothing new. */
const save = async (section: Section, next: Record<string, unknown>) => {
  const was = settings[section.id]
  settings[section.id] = next
  try {
    await saveSection(section.id, next)
    status("Saved")
  } catch (e) {
    settings[section.id] = was
    status(`Not saved: ${(e as Error).message}`, true)
  }
}

const update = async (section: Section, f: Field, raw: unknown) => {
  const values = settings[section.id]
  const value = raw === undefined || same(raw, fallback(f)) ? undefined : raw
  const meddling = f.warning && values[f.id] === undefined && value !== undefined
  if (!same(value, values[f.id]) && (!meddling || (await confirmChange(f)))) {
    const { [f.id]: _, ...rest } = values
    await save(section, value === undefined ? rest : { ...rest, [f.id]: value })
  }
  refresh(section, f)
}

const row = (section: Section, f: Field) => {
  const values = settings[section.id]
  const id = `${section.id}:${f.id}`
  const changed = values[f.id] !== undefined
  const parent = fieldsOf(section).find(p => p.id === f.parent)
  const inactive = parent && effective(parent, values) !== true
  const { el: input, read } = control(f, effective(f, values), id)
  input.disabled = !!inactive
  const error = h("p", { className: "error", hidden: true })
  input.addEventListener("change", () => {
    const result = read()
    if ("error" in result) return Object.assign(error, { textContent: result.error, hidden: false })
    update(section, f, result.value)
  })
  const reset = h("button", { type: "button", className: "reset", hidden: !changed, title: "Back to the default", onclick: () => update(section, f, undefined) }, "Reset")
  const className = ["row", changed && "changed", f.warning && "warned", f.parent && "sub"].filter(Boolean).join(" ")
  const el = h(
    "div",
    { className },
    h(
      "div",
      { className: "about" },
      h("label", { htmlFor: id }, f.label ?? h("code", {}, f.parent ? f.id : f.key)),
      f.warning && h("span", { className: "badge", title: f.warning }, "⚠ best left alone"),
      h("p", { className: "doc" }, f.doc),
      inactive && h("p", { className: "note" }, `Only used when ${parent.key} is on.`),
      changed && f.warning && h("p", { className: "warning" }, `⚠ ${f.warning}`),
      h("p", { className: "default" }, defaultText(section, f)),
    ),
    h("div", { className: "control" }, input, reset, error),
  )
  el.dataset.search = [f.id, f.label, f.doc].join(" ").toLowerCase()
  rows.set(id, el)
  return el
}

/** Re-renders a field's row and its sub-options' (whose state depends on it), keeping focus. */
const refresh = (section: Section, f: Field) => {
  for (const field of fieldsOf(section).filter(x => x === f || x.parent === f.id)) {
    const old = rows.get(`${section.id}:${field.id}`)!
    const focused = old.contains(document.activeElement)
    const fresh = row(section, field)
    old.replaceWith(fresh)
    if (focused) fresh.querySelector<HTMLElement>("input, select, textarea")?.focus()
  }
  updatePreview(section)
  filter()
}

const updatePreview = (section: Section) => {
  const pre = previews.get(section.id)
  if (pre && section.preview) pre.textContent = JSON.stringify(section.preview(settings[section.id]), null, 2)
}

const shortcuts = () => {
  const mac = isMac()
  const list = h("dl")
  const load = async () =>
    list.replaceChildren(
      ...shortcutRows(await chrome.commands.getAll(), mac).flatMap(r => [
        h("dt", {}, r.action),
        h("dd", {}, r.keys ? h("kbd", {}, r.keys) : h("span", { className: "note" }, "not set"), r.note && h("span", { className: "note" }, r.note)),
      ]),
    )
  load()
  addEventListener("focus", load) // after changing them on chrome://extensions/shortcuts
  return h(
    "section",
    { id: "shortcuts", className: "shortcuts" },
    h(
      "div",
      { className: "title" },
      h("h2", {}, "Keyboard shortcuts"),
      h("button", { type: "button", onclick: () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }) }, "Change shortcuts"),
    ),
    h(
      "p",
      { className: "doc" },
      "None of them is needed: the toolbar in the editor's corner, the editor's right-click menu and the popup of " +
        "gas-ide's button in Chrome's toolbar have the same. Chrome manages gas-ide's own shortcuts, which work while " +
        "a script.google.com tab is focused; the others are the editor's.",
    ),
    list,
  )
}

const renderSection = (section: Section) => {
  const values = settings[section.id]
  const groups = section.groups.map(g =>
    h(
      "details",
      { className: "group", open: !g.collapsed || g.fields.some(f => values[f.id] !== undefined) },
      h("summary", {}, h("h3", {}, g.title), g.collapsed && h("span", { className: "badge" }, "⚠ best left alone")),
      g.doc && h("p", { className: "doc" }, g.doc),
      ...g.fields.map(f => row(section, f)),
    ),
  )
  const pre = h("pre")
  previews.set(section.id, pre)
  const resetAll = async () => {
    if (!confirm(`Reset every ${section.title} setting to its default?`)) return
    await save(section, {})
    $(`#${section.id}`).replaceWith(renderSection(section))
    filter()
  }
  const el = h(
    "section",
    { id: section.id },
    h("div", { className: "title" }, h("h2", {}, section.title), h("button", { type: "button", onclick: resetAll }, "Reset all")),
    h("p", { className: "doc" }, section.doc),
    ...groups,
    section.preview && h("details", { className: "preview" }, h("summary", {}, h("h3", {}, "Effective config")), pre),
  )
  updatePreview(section)
  return el
}

const filter = () => {
  const query = $<HTMLInputElement>("#search").value.trim().toLowerCase()
  const changedOnly = $<HTMLInputElement>("#modified").checked
  rows.forEach(el => (el.hidden = !el.dataset.search!.includes(query) || (changedOnly && !el.classList.contains("changed"))))
  document.querySelectorAll<HTMLDetailsElement>("details.group").forEach(group => {
    const visible = [...group.querySelectorAll<HTMLElement>(".row")].some(r => !r.hidden)
    group.hidden = !visible
    if (visible && (query || changedOnly)) group.open = true
  })
}

const main = async () => {
  settings = await loadSettings()
  $("#nav").append(h("a", { href: "#shortcuts" }, "Shortcuts"), ...sections.map(s => h("a", { href: `#${s.id}` }, s.title)))
  $("#sections").append(shortcuts(), ...sections.map(renderSection))
  $("#search").addEventListener("input", filter)
  $("#modified").addEventListener("change", filter)
  // Changed elsewhere (the editor toolbar, the popup, another options tab): show it, so saving here keeps it.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return
    for (const section of sections) {
      const values = (changes[section.id]?.newValue ?? {}) as Record<string, unknown>
      if (!changes[section.id] || same(values, settings[section.id])) continue
      settings[section.id] = values
      $(`#${section.id}`).replaceWith(renderSection(section))
    }
    filter()
  })
}

main().catch(e => status(`Couldn't load the settings: ${(e as Error).message}`, true))
