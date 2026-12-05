import assert from "node:assert/strict"
import { test } from "node:test"
import type { FileMarkers, Marker } from "../src/markers.ts"
import type { GasFile } from "../src/shared.ts"
import { shortcutRows, keysFor, withKeys } from "../src/shortcuts.ts"
import { badge, describeError, formatNotice, nextOnClick, problemsText, statusTitle, summarize } from "../src/status.ts"

const file = (name: string, i: number): GasFile => ({ id: `file_${i}`, name, uri: `file:///editor-1/file_${i}.js`, language: "javascript", text: "" })
const marker = (severity: number): Marker => ({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2, severity, message: "", code: "1", source: "tsrs" })
const files = [file("Code.gs", 1), file("Util.gs", 2), file("Page.html", 3)]
const marked: FileMarkers[] = [
  { uri: files[0]!.uri, markers: [marker(8), marker(8), marker(4), marker(1)] },
  { uri: files[1]!.uri, markers: [] },
  { uri: files[2]!.uri, markers: [marker(4)] },
]

test("problems are errors and warnings per file; hints don't count", () => {
  assert.deepEqual(summarize(files, marked, 1), {
    errors: 2,
    warnings: 2,
    files: [
      { name: "Code.gs", count: 3 },
      { name: "Page.html", count: 1 },
    ],
    elsewhere: 1,
  })
  assert.equal(problemsText(summarize(files, marked, 0)), "2 errors, 2 warnings")
  assert.equal(problemsText(summarize(files, [marked[2]!], 0)), "1 warning")
  assert.equal(problemsText(summarize(files, [marked[1]!], 2)), "No problems, and 2 outside the project's files (see the console)")
})

test("the badge says what the last check found, and its tooltip what clicking does", () => {
  const problems = summarize(files, marked, 0)
  assert.deepEqual(badge({ running: false }), { tone: "idle", text: "Not checked" })
  assert.deepEqual(badge({ running: true }), { tone: "idle", text: "Checking…" })
  assert.deepEqual(badge({ running: true, problems }), { tone: "errors", text: "✕ 2  ⚠ 2" })
  assert.deepEqual(badge({ running: false, problems: summarize(files, [marked[2]!], 0) }), { tone: "warnings", text: "⚠ 1" })
  assert.deepEqual(badge({ running: false, problems: summarize(files, [], 0) }), { tone: "ok", text: "No problems" })
  assert.deepEqual(badge({ running: false, problems, error: "boom" }), { tone: "error", text: "Check failed" })
  assert.deepEqual(badge({ running: false, problems: summarize(files, [], 2) }), { tone: "warnings", text: "⚠ 2 elsewhere" })

  // Clicking goes to the next problem only when the tooltip says so.
  assert.equal(nextOnClick({ running: false, problems }), true)
  assert.equal(nextOnClick({ running: true, problems, error: "boom" }), true)
  assert.match(statusTitle({ running: true, problems, error: "boom" }), /next one/)
  assert.equal(nextOnClick({ running: false, problems, error: "boom" }), false)
  assert.equal(nextOnClick({ running: false, problems: summarize(files, [], 2) }), false)
  assert.equal(nextOnClick({ running: false }), false)

  assert.equal(statusTitle({ running: false }, "Alt+Shift+K"), "Not type-checked yet. Click to check the project (Alt+Shift+K).")
  assert.equal(statusTitle({ running: false, problems }), "2 errors, 2 warnings in Code.gs (3), Page.html (1). Click for the next one (F8).")
  assert.equal(statusTitle({ running: false, problems: summarize(files, [], 0) }, "K"), "No problems. Click to check again (K).")
  assert.equal(statusTitle({ running: false, error: "Error: boom\n    at x" }), "The last type-check failed: Error: boom. Click to try again.")
})

test("formatting outcomes become notices; a save that changed nothing says nothing", () => {
  assert.deepEqual(formatNotice({ kind: "formatted", name: "Code.gs" }), { text: "Formatted Code.gs" })
  assert.deepEqual(formatNotice({ kind: "unchanged", name: "Code.gs" }), { text: "Code.gs is formatted already" })
  assert.equal(formatNotice({ kind: "unchanged", name: "Code.gs" }, true), undefined)
  assert.deepEqual(formatNotice({ kind: "skipped", reason: "no active file in the editor" }), { text: "Not formatted: no active file in the editor" })
  assert.deepEqual(formatNotice({ kind: "failed", error: "SyntaxError: x\nstack" }, true), { text: "Couldn't format, saved as it was: SyntaxError: x", error: true })
  assert.match(describeError("Error: Extension context invalidated."), /reload this page/)
})

test("shortcuts show Chrome's keys, else the editor's own, per platform", () => {
  const commands = [
    { name: "run", description: "Type-check", shortcut: "Ctrl+Shift+K" },
    { name: "format", description: "Format", shortcut: "" },
    { name: "_execute_action", description: "", shortcut: "" },
  ]
  assert.equal(keysFor(commands, "run", false), "Ctrl+Shift+K")
  assert.equal(keysFor(commands, "format", false), "Alt+Shift+F")
  assert.equal(keysFor([], "format", true), "⌥⇧F")
  assert.equal(withKeys("Format", "Alt+Shift+F"), "Format (Alt+Shift+F)")
  assert.equal(withKeys("Format"), "Format")
  const rows = shortcutRows(commands, false)
  assert.deepEqual(rows[0], { action: "Type-check the project", keys: "Ctrl+Shift+K" })
  assert.equal(rows[1]?.keys, "Alt+Shift+F")
  assert.match(rows[1]?.note ?? "", /In the editor only/)
  assert.equal(rows.find(r => r.action.startsWith("Save"))?.keys, "Ctrl+S")
  assert.equal(shortcutRows(commands, true).find(r => r.action.startsWith("Save"))?.keys, "⌘S")
  assert.equal(rows.at(-1)?.keys, undefined)
})
