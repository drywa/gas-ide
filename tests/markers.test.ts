import { tsc } from "@tsrs/wasm"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { gasTypes } from "../build.ts"
import { args, projectFiles } from "../src/check.ts"
import { toMarkers } from "../src/markers.ts"
import { typescriptConfig } from "../src/settings-typescript.ts"
import type { GasFile } from "../src/shared.ts"

const file = (name: string, language: string, text: string, i = 0): GasFile => ({
  id: `file_${i + 1}`,
  name,
  uri: `file:///editor-1/file_${i + 1}.js`,
  language,
  text,
  version: i + 10,
})
const at = (line: number, character: number) => ({ line, character })

test("tsrs diagnostics become markers on their file's model, and every checked file gets a list", async () => {
  const read = (name: string) => readFile(new URL(`fixtures/${name}`, import.meta.url), "utf8")
  const files = [file("Code.gs", "javascript", await read("Code.gs")), file("Util.gs", "javascript", await read("Util.gs"), 1), file("appsscript.json", "json", "{}", 2)]
  const { diagnostics = [] } = await tsc(args, { files: projectFiles(files, await gasTypes(), typescriptConfig({})), diagnostics: "json" })
  const { files: marked, unmapped } = toMarkers(files, diagnostics)
  assert.deepEqual(unmapped, [])
  assert.deepEqual(marked.map(f => [f.uri, f.version, f.markers.length]), [
    ["file:///editor-1/file_1.js", 10, 2],
    ["file:///editor-1/file_2.js", 11, 0],
  ])
  // Code.gs:10 `sheet.autoResizeColumns(1, 3, true)`: the extra `true` is underlined, columns 1-based.
  const { startLineNumber, startColumn, endLineNumber, endColumn, severity, code, source, message } = marked[0]!.markers[0]!
  assert.deepEqual([startLineNumber, startColumn, endLineNumber, endColumn, severity, code, source], [10, 33, 10, 37, 8, "2554", "tsrs"])
  assert.match(message, /Expected 2 arguments, but got 3/)
})

test("chains are indented, related locations outside the project are dropped, tags and severities map", () => {
  const files = [file("Code.gs", "javascript", ""), file("Page.html", "html", "", 1)]
  const base = { pos: 0, end: 1, startPosition: at(0, 0), endPosition: at(0, 1), code: 2322, category: 1 as const }
  const { files: marked, unmapped } = toMarkers(files, [
    {
      ...base,
      fileName: "/src/Code.js",
      text: "Type A is not assignable to B.",
      messageChain: [{ ...base, text: "Types of property 'a' are incompatible.", messageChain: [{ ...base, text: "string vs number" }] }],
      relatedInformation: [
        { ...base, fileName: "/html/Page.js", startPosition: at(2, 4), endPosition: at(2, 5), category: 3, text: "Declared here." },
        { ...base, fileName: "/node_modules/@types/google-apps-script/index.d.ts", category: 3, text: "In a lib." },
      ],
    },
    { ...base, fileName: "/html/Page.js", category: 0, code: 6133, text: "unused", reportsUnnecessary: true, reportsDeprecated: true },
    { ...base, text: "tsconfig problem" },
  ])
  const [gs, page] = marked
  assert.equal(gs?.markers[0]?.message, "Type A is not assignable to B.\n  Types of property 'a' are incompatible.\n    string vs number")
  assert.deepEqual(gs?.markers[0]?.relatedInformation, [
    { startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 6, resource: "file:///editor-1/file_2.js", message: "Declared here." },
  ])
  assert.equal(gs?.markers[0]?.tags, undefined)
  assert.deepEqual(page?.markers.map(m => [m.severity, m.tags]), [[4, [1, 2]]])
  assert.deepEqual(unmapped.map(d => d.text), ["tsconfig problem"])
})
