import { tsc } from "@tsrs/wasm"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { gasTypes } from "../build.ts"
import { args, htmlArgs, htmlScript, projectFiles } from "../src/check.ts"
import { typescriptConfig } from "../src/settings-typescript.ts"

const read = (name: string) => readFile(new URL(`fixtures/${name}`, import.meta.url), "utf8")
const file = (name: string, language: string, text: string, i = 0) => ({ id: `file_${i + 1}`, name, uri: `test://${name}`, language, text })
const found = (result: Awaited<ReturnType<typeof tsc>>) =>
  (result.diagnostics ?? []).map(d => `${d.fileName}:${(d.startPosition?.line ?? -1) + 1} TS${d.code}`).sort()

test("GAS globals resolve through the in-memory @types and real errors are reported", async () => {
  const files = await Promise.all(["Code.gs", "Util.gs"].map(async (name, i) => file(name, "javascript", await read(name), i)))
  const result = await tsc(args, { files: projectFiles(files, await gasTypes(), typescriptConfig({})), diagnostics: "json" })
  assert.equal(result.stderr, "")
  assert.deepEqual(found(result), ["/src/Code.js:10 TS2554", "/src/Code.js:12 TS2584"])
})

test("a page's script keeps its line and column, and everything else is blank", async () => {
  const html = await read("Page.html")
  const js = htmlScript(html)
  assert.equal(js.length, html.length)
  assert.deepEqual([...js.matchAll(/\n/g)].map(m => m.index), [...html.matchAll(/\n/g)].map(m => m.index))
  const lines = js.split("\n")
  const source = html.split("\n")
  const pad = (line?: string) => line?.replace(/<\?!?=.*?\?>/, s => "_gs".padEnd(s.length))
  assert.equal(lines[12], pad(source[12])) // const items = <?!= JSON.stringify(items) ?>;
  assert.equal(lines[13], pad(source[13])) // const user = "<?= user ?>";
  assert.equal(lines[14]?.trim(), "") // <? if (debug) { ?>
  assert.equal(lines[17], source[17])
  // src=, a non-JS type and a commented-out block are left out; the next block starts after a `;`.
  assert.doesNotMatch(js, /cdn|\{\{|commentedOut/)
  assert.match(lines[19] ?? "", /^ {4};\s*$/)
  assert.equal(htmlScript("<p><?= x ?></p>"), "")
})

test("pages are checked against the DOM and google.script, not the Apps Script services", async () => {
  const files = [
    file("Page.html", "html", await read("Page.html")),
    // Its own module: the same top-level `const` as Page.html isn't a redeclaration.
    file("Other.html", "html", "<script>\nconst items = [1]\nitems.push('x')\n</script>\n", 1),
    file("Code.gs", "javascript", "function f() { return SpreadsheetApp.getActive() }\n", 2),
  ]
  const project = projectFiles(files, await gasTypes(), typescriptConfig({}))
  const html = await tsc(htmlArgs, { files: project, diagnostics: "json" })
  assert.equal(html.stderr, "")
  // Page.html:18 `getElementById` may be null, and `i` is implicitly any since `items` came from a scriptlet (the
  // TS7006 noise .gs files have too); :22 a server-only service; Other.html:3 a string into number[].
  assert.deepEqual(found(html), [
    "/html/Other.js:3 TS2345",
    "/html/Page.js:18 TS2531",
    "/html/Page.js:18 TS7006",
    "/html/Page.js:22 TS2304",
  ])
  assert.deepEqual(found(await tsc(args, { files: project, diagnostics: "json" })), [])
})

test("TypeScript settings reach the programs", async () => {
  const files = [file("Page.html", "html", await read("Page.html")), file("Code.gs", "javascript", "function f(a) { return a }\n", 1)]
  const project = projectFiles(files, await gasTypes(), typescriptConfig({ noImplicitAny: false, "gs.lib": ["es2020", "dom"] }))
  assert.deepEqual(found(await tsc(htmlArgs, { files: project, diagnostics: "json" })), [
    "/html/Page.js:18 TS2531",
    "/html/Page.js:22 TS2304",
  ])
  assert.match(project["/tsconfig.json"]!, /"lib":\["es2020","dom"\]/)
  assert.doesNotMatch(project["/tsconfig.html.json"]!, /"es2020"/)
})
