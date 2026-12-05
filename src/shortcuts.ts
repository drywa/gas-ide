// The keyboard shortcuts, for the toolbar's menu, the popup and the options page. Chrome manages gas-ide's own commands
// (chrome.commands, changed on chrome://extensions/shortcuts); the rest are Monaco's, which gas-ide feeds with its
// problems and makes work across files.

/** What chrome.commands.getAll gives. */
export type Command = { name?: string; description?: string; shortcut?: string }
export type CommandName = "run" | "format"
/** `keys` is missing when nothing triggers it; `note` says where it works when that's not obvious. */
export type Row = { action: string; keys?: string; note?: string }

/**
 * The key each command also has inside the editor, with Alt+Shift, as a Monaco keybinding: the manifest's suggested
 * one, so it works there even when Chrome couldn't assign it (another extension has it) or it was cleared.
 */
export const EDITOR_KEYS: Record<CommandName, string> = { run: "K", format: "F" }

export const COMMAND_LABELS: Record<CommandName, string> = { run: "Type-check the project", format: "Format the active file" }

export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform)

/** Alt+Shift+K, as Chrome and Monaco show it on the platform. */
export const editorKeys = (name: CommandName, mac: boolean) => `${mac ? "⌥⇧" : "Alt+Shift+"}${EDITOR_KEYS[name]}`

/** What triggers the command: Chrome's shortcut, else the editor's own key. */
export const keysFor = (commands: Command[], name: CommandName, mac: boolean) =>
  commands.find(c => c.name === name)?.shortcut || editorKeys(name, mac)

export const withKeys = (label: string, keys?: string) => (keys ? `${label} (${keys})` : label)

export const shortcutRows = (commands: Command[], mac: boolean): Row[] => {
  const shortcut = (name: string) => commands.find(c => c.name === name)?.shortcut || undefined
  const command = (name: CommandName): Row => {
    const own = editorKeys(name, mac)
    return shortcut(name)
      ? { action: COMMAND_LABELS[name], keys: shortcut(name) }
      : { action: COMMAND_LABELS[name], keys: own, note: `In the editor only: Chrome has no shortcut set for it (${own} may be taken by another extension).` }
  }
  return [
    command("run"),
    command("format"),
    { action: "Save; formats the file first when Format on save is on", keys: mac ? "⌘S" : "Ctrl+S" },
    { action: "Next / previous problem", keys: "F8 / Shift+F8" },
    { action: "Go to definition, also in other files", keys: mac ? "⌘-click" : "Ctrl+click" },
    { action: "All editor commands, gas-ide's included", keys: "F1" },
    { action: "Open the gas-ide popup", keys: shortcut("_execute_action") },
  ]
}
