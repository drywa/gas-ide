import { getBuffer } from "@dprint/oxc"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { oxfmt, runFormat } from "../src/format.ts"

const format = oxfmt(new WebAssembly.Module(getBuffer()))
const file = (name: string, language: string, text: string) => ({ id: "file_1", name, uri: `test://${name}`, language, text })
const scriptlets = (s: string) => s.match(/<\?(?:[^?]|\?(?!>))*\?>/g)

test("formats a script and returns a patch", async () => {
  const result = await runFormat(file("Code.gs", "javascript", "function  a(){return {b:1}}"), () => format)
  assert.ok(result.ok, !result.ok ? result.error : "")
  assert.equal(result.value.output, "function a() {\n  return { b: 1 };\n}\n")
  assert.match(result.value.patch, /^\+function a\(\) \{$/m)
})

test("output is stable on the fixtures", async () => {
  for (const name of ["Code.gs", "Util.gs"]) {
    const once = format(await readFile(new URL(`fixtures/${name}`, import.meta.url), "utf8"), "javascript")
    assert.equal(format(once, "javascript"), once, name)
  }
})

test("a syntax error is a failed outcome, not a throw", async () => {
  const result = await runFormat(file("Bad.gs", "javascript", "function ("), () => format)
  assert.ok(!result.ok)
  assert.match(result.error, /Expected function name/)
})

test("recovers after a stack overflow poisons the wasm instance", () => {
  const fresh = oxfmt(new WebAssembly.Module(getBuffer()))
  assert.throws(() => fresh(`const x = ${"[".repeat(5000)}${"]".repeat(5000)}\n`, "javascript"))
  assert.equal(fresh("let  a=1", "javascript"), "let a = 1;\n")
})

test("formats JSON", () => {
  assert.equal(format('{"timeZone":"Europe/Warsaw","runtimeVersion":"V8"}', "json"), '{ "timeZone": "Europe/Warsaw", "runtimeVersion": "V8" }\n')
})

test("HTML templates keep every scriptlet verbatim while the HTML, script and style around them are formatted", () => {
  // The <li> line is 82 columns with its scriptlets, so it wraps: placeholders are padded to the scriptlet's width.
  const text = `<ul>
<? items.forEach(item => { ?>
<li class="item <?= item.cls ?>"><?= item.n > 1 ? "many   items" : "one" ?></li>
<? }) ?>
</ul>
<input type="checkbox" <?= checked ? 'checked' : '' ?> name="x">
<script>
const items = <?!= JSON.stringify(items) ?>;
<? if (debug) { ?>
console.log( items )
<? } ?>
</script>
<style>
body{background:<?= bg ?>}
</style>
`
  const out = format(text, "html")
  assert.equal(
    out,
    `<ul>
  <? items.forEach(item => { ?>
  <li class="item <?= item.cls ?>">
    <?= item.n > 1 ? "many   items" : "one" ?>
  </li>
  <? }) ?>
</ul>
<input type="checkbox" <?= checked ? 'checked' : '' ?> name="x" />
<script>
  const items = <?!= JSON.stringify(items) ?>;
  <? if (debug) { ?>
  console.log(items);
  <? } ?>
</script>
<style>
  body {
    background: <?= bg ?>;
  }
</style>
`,
  )
  assert.deepEqual(scriptlets(out), scriptlets(text))
  assert.equal(format(out, "html"), out)
})

test("a scriptlet ends at the first ?>, so neighbours on one line stay separate", () => {
  const out = format(`<div><? if (a) { ?><p>x</p>   <? } ?></div>\n`, "html")
  assert.deepEqual(scriptlets(out), ["<? if (a) { ?>", "<? } ?>"])
})

test("an attribute scriptlet in a tag that wraps formats again unchanged", () => {
  const text = `<input type="checkbox" <?= checked ? 'checked' : '' ?> name="selection" class="form-check-input" id="pick">\n`
  const out = format(text, "html")
  assert.match(out, /^  <\?= checked \? 'checked' : '' \?>$/m)
  assert.equal(format(out, "html"), out)
})
