import assert from "node:assert/strict"
import { test } from "node:test"
import { buildSnapshot, formatTarget, resIdOf, type ModelInfo, type SidebarEntry } from "../src/snapshot.ts"

// Shapes as seen on script.google.com: Monaco URIs use the sidebar's res-id, not the file name.
const model = (id: string, ext: string, language: string): ModelInfo => ({
  uri: `file:///editor-1/${id}.${ext}`,
  path: `/editor-1/${id}.${ext}`,
  language,
  text: `// ${id}`,
})
const models = [model("file_1", "js", "javascript"), model("file_2", "html", "html")]
const sidebar = (selected: string): SidebarEntry[] => [
  { id: "file_1", name: "Code.gs", selected: selected === "file_1" },
  { id: "file_2", name: "index.html", selected: selected === "file_2" },
]

test("res-id is the model's base name without extension", () => {
  assert.equal(resIdOf("/editor-1/file_1.js"), "file_1")
  assert.equal(resIdOf("/editor-1/file_12.html"), "file_12")
})

test("models get their real names from the sidebar", () => {
  const snapshot = buildSnapshot(models, sidebar("file_1"), models[0]?.uri)
  assert.deepEqual(snapshot.files.map(f => [f.id, f.name]), [["file_1", "Code.gs"], ["file_2", "index.html"]])
  assert.deepEqual(snapshot.warnings, [])
})

test("without a sidebar, falls back to Monaco names and warns", () => {
  const snapshot = buildSnapshot(models, [], models[0]?.uri)
  assert.deepEqual(snapshot.files.map(f => f.name), ["file_1.js", "file_2.html"])
  assert.equal(snapshot.warnings.length, 1)
})

test("active comes from the editor, else the sidebar selection; a mismatch is warned", () => {
  assert.equal(buildSnapshot(models, sidebar("file_2")).active, models[1]?.uri)
  const mismatch = buildSnapshot(models, sidebar("file_2"), models[0]?.uri)
  assert.equal(mismatch.active, models[0]?.uri)
  assert.match(mismatch.warnings[0] ?? "", /sidebar selects/)
})

test("formats the active file (script or HTML), and skips (no fallback) when it's unsupported or missing", () => {
  assert.equal(formatTarget(buildSnapshot(models, sidebar("file_1"), models[0]?.uri)).file?.name, "Code.gs")
  assert.equal(formatTarget(buildSnapshot(models, sidebar("file_2"), models[1]?.uri)).file?.name, "index.html")
  const notes = model("file_3", "txt", "plaintext")
  assert.deepEqual(formatTarget(buildSnapshot([notes], [], notes.uri)), {
    skipped: "active file file_3.txt is plaintext, which isn't formatted",
  })
  assert.deepEqual(formatTarget(buildSnapshot(models, [])), { skipped: "no active file in the editor" })
})
