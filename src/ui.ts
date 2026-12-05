// The toolbar in the editor's bottom-right corner, so nothing needs a shortcut: the last type-check's problems (click
// for the next one), Check and Format buttons, and a menu with the main settings and every shortcut. In a closed
// shadow root, so the page's CSS and the toolbar's don't meet. It floats over the largest visible Monaco editor, found
// by Monaco's own class names, which unlike the page's aren't obfuscated.
import { h } from "./dom.ts"
import type { ExtensionConfig } from "./settings.ts"
import { isMac, keysFor, COMMAND_LABELS, shortcutRows, withKeys, type Command } from "./shortcuts.ts"
import { badge, statusTitle, type CheckStatus, type Notice } from "./status.ts"
import css from "./ui.css"

export type ToolbarState = { status: CheckStatus; config: ExtensionConfig; commands: Command[] }
export type ToolbarActions = {
  check(): void
  format(): void
  /** The problem count was clicked. */
  badge(): void
  set<K extends keyof ExtensionConfig>(id: K, value: ExtensionConfig[K]): void
  settings(): void
  shortcuts(): void
  menuOpened(): void
}
export type Toolbar = ReturnType<typeof mountToolbar>

/** How often to look for the editor again: the page swaps and hides editors without any event content can see. */
const PLACE_MS = 500
const TOAST_MS = 3000
const ERROR_MS = 8000

/** The editor to float over: the largest visible one that isn't inside another (a peek's). */
const mainEditor = () => {
  let best: HTMLElement | undefined
  let area = 0
  for (const el of document.querySelectorAll<HTMLElement>(".monaco-editor")) {
    if (el.parentElement?.closest(".monaco-editor")) continue
    const { width, height } = el.getBoundingClientRect()
    if (width * height > area) [best, area] = [el, width * height]
  }
  return best
}

const background = (el: Element | null) => {
  const [r, g = 0, b = 0, alpha = 1] = (el && getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number)) || []
  return r === undefined || alpha === 0 ? undefined : 0.299 * r + 0.587 * g + 0.114 * b
}
/** From the editor's background rather than its theme's name, which the page may choose freely. */
const isDark = (editor: HTMLElement) => (background(editor.querySelector(".monaco-editor-background")) ?? background(editor) ?? 255) < 128

export const mountToolbar = (actions: ToolbarActions) => {
  const mac = isMac()
  const host = document.createElement("gas-ide-toolbar")
  const root = host.attachShadow({ mode: "closed" })
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    root.adoptedStyleSheets = [sheet]
  } catch {
    root.append(h("style", {}, css))
  }

  // Clicking these leaves the focus in the editor, so typing goes on where it was.
  const keepFocus = (e: MouseEvent) => e.preventDefault()
  const button = (className: string, text: string, onclick: (e: MouseEvent) => void) =>
    h("button", { type: "button", className, onclick, onmousedown: keepFocus }, text)

  const spinner = h("span", { className: "spinner" })
  const count = h("span")
  const status = h("button", { type: "button", className: "badge", onclick: actions.badge, onmousedown: keepFocus }, spinner, count)
  const check = button("check", "Check", actions.check)
  const format = button("format", "Format", actions.format)
  const more = button("more", "⋯", e => setMenu(!open, e.detail === 0))
  more.setAttribute("aria-label", "gas-ide settings and keyboard shortcuts")
  more.setAttribute("aria-haspopup", "dialog")
  more.title = "Settings and keyboard shortcuts"

  const toggle = <K extends keyof ExtensionConfig>(label: string, title: string, id: K, value: (checked: boolean) => ExtensionConfig[K]) => {
    const input = h("input", { type: "checkbox", onchange: () => actions.set(id, value(input.checked)) })
    return [input, h("label", { title }, input, label)] as const
  }
  const [formatOnSave, formatOnSaveRow] = toggle(
    `Format on save (${mac ? "⌘S" : "Ctrl+S"})`,
    "Format the active file with oxfmt when you save it, as one undo step",
    "formatOnSave",
    on => on,
  )
  const [live, liveRow] = toggle(
    "Type-check as you type",
    "Off: only with Check, the editor's right-click menu or the type-check shortcut",
    "check",
    on => (on ? "live" : "manual"),
  )
  const shortcuts = h("dl")
  const menu = h(
    "div",
    { className: "menu", hidden: true, role: "dialog", ariaLabel: "gas-ide" },
    h("header", {}, h("h2", {}, "gas-ide"), button("close", "✕", () => setMenu(false))),
    h("h3", {}, "Settings"),
    formatOnSaveRow,
    liveRow,
    h("h3", {}, "Keyboard shortcuts"),
    shortcuts,
    h("p", { className: "note" }, "Check and Format are in the editor's right-click menu too."),
    h(
      "div",
      { className: "links" },
      button("", "Change shortcuts", actions.shortcuts),
      button("", "All settings", actions.settings),
      Object.assign(button("", "Hide toolbar", () => actions.set("toolbar", false)), {
        title: "Bring it back from gas-ide's button in Chrome's toolbar, or in the settings",
      }),
    ),
  )
  const toast = h("div", { className: "toast", role: "status", onclick: () => (toast.textContent = "") })
  const bar = h("div", { className: "bar", role: "toolbar", ariaLabel: "gas-ide" }, status, h("span", { className: "sep" }), check, format, more)
  root.append(h("div", { className: "stack" }, menu, toast, bar))

  let open = false
  const setMenu = (next: boolean, focus = false) => {
    const had = root.activeElement && menu.contains(root.activeElement)
    open = next
    menu.hidden = !next
    more.setAttribute("aria-expanded", String(next))
    if (next) {
      toast.textContent = "" // the intro, say, which the menu shows in full
      actions.menuOpened()
    }
    if (next && focus) menu.querySelector("input")?.focus()
    if (!next && had) more.focus()
  }
  const onKey = (e: KeyboardEvent) => open && e.key === "Escape" && setMenu(false)
  const onPointer = (e: PointerEvent) => open && !e.composedPath().includes(host) && setMenu(false)
  document.addEventListener("keydown", onKey, true)
  document.addEventListener("pointerdown", onPointer, true)

  let toastTimer: ReturnType<typeof setTimeout> | undefined
  const notify = ({ text, error }: Notice, ms = error ? ERROR_MS : TOAST_MS) => {
    toast.textContent = text
    toast.classList.toggle("error", !!error)
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (toast.textContent = ""), ms)
  }

  let observed: HTMLElement | undefined
  const resized = new ResizeObserver(() => place())
  const place = () => {
    if (!host.isConnected) document.body.append(host)
    const editor = mainEditor()
    host.hidden = !editor
    if (!editor) return
    if (editor !== observed) {
      resized.disconnect()
      resized.observe(editor)
      observed = editor
    }
    const r = editor.getBoundingClientRect()
    const { clientWidth, clientHeight } = document.documentElement
    host.style.setProperty("right", `${Math.max(0, clientWidth - r.right) + 24}px`)
    host.style.setProperty("bottom", `${Math.max(0, clientHeight - r.bottom) + 16}px`)
    host.style.setProperty("--menu-height", `${Math.max(160, r.height - 72)}px`)
    host.classList.toggle("dark", isDark(editor))
  }
  const timer = setInterval(place, PLACE_MS)
  addEventListener("resize", place)
  place()

  let listed: Command[] | undefined
  const render = ({ status: checked, config, commands }: ToolbarState) => {
    const { tone, text } = badge(checked)
    status.className = `badge ${tone}${checked.running ? " running" : ""}`
    count.textContent = text
    const title = statusTitle(checked, keysFor(commands, "run", mac))
    status.title = title
    status.setAttribute("aria-label", title)
    check.title = withKeys(COMMAND_LABELS.run, keysFor(commands, "run", mac))
    format.title = withKeys(COMMAND_LABELS.format, keysFor(commands, "format", mac))
    formatOnSave.checked = config.formatOnSave
    live.checked = config.check === "live"
    if (commands === listed) return
    listed = commands
    shortcuts.replaceChildren(
      ...shortcutRows(commands, mac)
        .filter(r => r.keys)
        .flatMap(r => [h("dt", { title: r.note ?? "" }, r.action), h("dd", {}, h("kbd", {}, r.keys!))]),
    )
  }

  return {
    render,
    notify,
    openMenu: () => setMenu(true, true),
    remove: () => {
      clearInterval(timer)
      clearTimeout(toastTimer)
      resized.disconnect()
      removeEventListener("resize", place)
      document.removeEventListener("keydown", onKey, true)
      document.removeEventListener("pointerdown", onPointer, true)
      host.remove()
    },
  }
}
