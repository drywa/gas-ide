// The popup of gas-ide's button in Chrome's toolbar: the tab's type-check with Check and Format, the main settings,
// and every keyboard shortcut. The same as the editor toolbar has, for when it's hidden or the editor is elsewhere.
import { h } from "./dom.ts"
import { extensionConfig, setExtension, type ExtensionConfig, type Values } from "./settings.ts"
import type { TabMessage } from "./shared.ts"
import { isMac, keysFor, COMMAND_LABELS, shortcutRows, withKeys } from "./shortcuts.ts"
import { badge, problemsText, type CheckStatus, type Notice } from "./status.ts"

/** The tab's status is asked for again this often while the popup is open, to follow a check as it runs. */
const POLL_MS = 700
const mac = isMac()

const main = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const commands = await chrome.commands.getAll()
  const tell = async <T>(message: TabMessage): Promise<T> => {
    if (tab?.id === undefined) throw new Error("no tab")
    return chrome.tabs.sendMessage(tab.id, message)
  }

  const state = h("p", { className: "state" })
  const files = h("p", { className: "files" })
  const notice = h("p", { className: "notice", role: "status" })
  const run = (type: TabMessage["type"]) => () => void tell({ type }).then(refresh, refresh)
  const check = h("button", { type: "button", title: withKeys(COMMAND_LABELS.run, keysFor(commands, "run", mac)), onclick: run("run") }, "Check")
  const format = h("button", { type: "button", title: withKeys(COMMAND_LABELS.format, keysFor(commands, "format", mac)), onclick: run("format") }, "Format")

  const refresh = async () => {
    try {
      const answer = await tell<{ status: CheckStatus; notice?: Notice } | undefined>({ type: "status" })
      if (!answer) throw new Error("no answer")
      const { status } = answer
      const { tone, text } = badge(status)
      const label = status.running && status.problems ? `${text} · checking…` : text
      Object.assign(state, { className: `state ${tone}`, textContent: label, title: status.problems ? problemsText(status.problems) : "" })
      files.textContent = status.problems?.files.map(f => `${f.name} (${f.count})`).join(", ") ?? ""
      Object.assign(notice, { textContent: answer.notice?.text ?? "", className: answer.notice?.error ? "notice error" : "notice" })
      check.disabled = format.disabled = false
    } catch {
      // No frame of the tab answered: not the Apps Script editor, or opened before gas-ide was installed or reloaded.
      Object.assign(state, { className: "state idle", textContent: "No Apps Script editor in this tab. If one is open, reload the page.", title: "" })
      files.textContent = notice.textContent = ""
      check.disabled = format.disabled = true
    }
  }

  const toggle = <K extends keyof ExtensionConfig>(label: string, title: string, id: K, value: (on: boolean) => ExtensionConfig[K], on: (c: ExtensionConfig) => boolean) => {
    const input = h("input", {
      type: "checkbox",
      onchange: () =>
        void setExtension(id, value(input.checked)).catch(e =>
          Object.assign(notice, { textContent: `Not saved: ${(e as Error).message}`, className: "notice error" }),
        ),
    })
    return { row: h("label", { title }, input, label), sync: (c: ExtensionConfig) => (input.checked = on(c)) }
  }
  const toggles = [
    toggle(`Format on save (${mac ? "⌘S" : "Ctrl+S"})`, "Format the active file with oxfmt when you save it, as one undo step", "formatOnSave", on => on, c => c.formatOnSave),
    toggle("Type-check as you type", "Off: only with Check, the editor's right-click menu or the type-check shortcut", "check", on => (on ? "live" : "manual"), c => c.check === "live"),
    toggle("Toolbar in the editor", "The problems, Check, Format and these settings in the editor's corner", "toolbar", on => on, c => c.toolbar),
  ]
  const syncToggles = (values: unknown) => toggles.forEach(t => t.sync(extensionConfig((values ?? {}) as Values)))
  syncToggles((await chrome.storage.sync.get("extension")).extension)
  chrome.storage.onChanged.addListener((changes, area) => area === "sync" && changes.extension && syncToggles(changes.extension.newValue))

  const shortcuts = shortcutRows(commands, mac)
    .filter(r => r.keys)
    .flatMap(r => [h("dt", { title: r.note ?? "" }, r.action), h("dd", {}, h("kbd", {}, r.keys!))])

  document.querySelector("#app")!.append(
    h("h1", {}, "gas-ide"),
    h("div", { className: "tab" }, state, check, format),
    files,
    notice,
    h("h2", {}, "Settings"),
    ...toggles.map(t => t.row),
    h("h2", {}, "Keyboard shortcuts"),
    h("dl", {}, ...shortcuts),
    h(
      "div",
      { className: "links" },
      h("button", { type: "button", onclick: () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" }) }, "Change shortcuts"),
      h("button", { type: "button", onclick: () => void chrome.runtime.openOptionsPage() }, "All settings"),
    ),
  )
  await refresh()
  setInterval(refresh, POLL_MS)
}

main().catch(e => document.body.append(h("p", { className: "error" }, `gas-ide: ${(e as Error).message}`)))
