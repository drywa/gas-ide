import assert from "node:assert/strict"
import { test } from "node:test"
import { oxfmt, oxfmtConfig } from "../src/settings-oxfmt.ts"
import { typescript, typescriptConfig } from "../src/settings-typescript.ts"
import { extension, extensionConfig, fieldsOf, withValue } from "../src/settings.ts"

test("every field has a unique id, docs, and a default among its values", () => {
  for (const section of [extension, oxfmt, typescript]) {
    const fields = fieldsOf(section)
    const ids = fields.map(f => f.id)
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], section.id)
    for (const f of fields) {
      assert.ok(f.doc, f.id)
      if (f.type === "enum") for (const v of [f.default, f.preset]) assert.ok(v === undefined || f.values?.includes(v as string), f.id)
      if (f.parent) assert.equal(fields.find(p => p.id === f.parent)?.type, "boolean", f.id)
    }
  }
})

test("unset settings give gas-ide's defaults", () => {
  const config = { formatOnSave: false, check: "live", checkDelay: 500, toolbar: true, debug: false }
  assert.deepEqual(extensionConfig({}), config)
  assert.deepEqual(extensionConfig({ check: "manual", checkDelay: 2000, toolbar: false }), { ...config, check: "manual", checkDelay: 2000, toolbar: false })
  assert.deepEqual(oxfmtConfig({}), { lineWidth: 80, jsdoc: { addDefaultToDescription: false } })
  const common = { strict: true, allowJs: true, checkJs: true, skipLibCheck: true, noEmit: true }
  assert.deepEqual(typescriptConfig({}), {
    gs: { ...common, target: "es2020", lib: ["es2020"], types: ["google-apps-script"] },
    html: { ...common, target: "es2022", lib: ["es2022", "dom", "dom.iterable"], types: ["google.script.client-side"], moduleDetection: "force" },
    fast: false,
  })
})

test("one setting changed from the toolbar or popup is stored only while it differs from its default", () => {
  const field = (id: string) => fieldsOf(extension).find(f => f.id === id)!
  assert.deepEqual(withValue({ debug: true }, field("formatOnSave"), true), { debug: true, formatOnSave: true })
  assert.deepEqual(withValue({ debug: true, formatOnSave: true }, field("formatOnSave"), false), { debug: true })
  assert.deepEqual(withValue({}, field("check"), "live"), {})
  assert.deepEqual(withValue({}, field("toolbar"), false), { toolbar: false })
  assert.deepEqual(withValue({ toolbar: false }, field("toolbar"), true), {})
})

test("oxfmt sub-options become the object form only while their option is on", () => {
  // jsdoc is on by gas-ide's preset, along with its own sub-option preset; turned off, the sub-options are dropped.
  assert.deepEqual(oxfmtConfig({ "jsdoc.capitalizeDescriptions": false }), {
    lineWidth: 80,
    jsdoc: { capitalizeDescriptions: false, addDefaultToDescription: false },
  })
  assert.deepEqual(oxfmtConfig({ jsdoc: false, "jsdoc.capitalizeDescriptions": false }), { lineWidth: 80, jsdoc: false })
  assert.deepEqual(oxfmtConfig({ sortImports: true }), { lineWidth: 80, jsdoc: { addDefaultToDescription: false }, sortImports: true })
  // sortPackageJson is on by default, so a sub-option alone turns it into an object; turned off, it's just false.
  const jsdoc = { addDefaultToDescription: false }
  assert.deepEqual(oxfmtConfig({ "sortPackageJson.sortScripts": true }), { lineWidth: 80, jsdoc, sortPackageJson: { sortScripts: true } })
  assert.deepEqual(oxfmtConfig({ sortPackageJson: false, "sortPackageJson.sortScripts": true }), { lineWidth: 80, jsdoc, sortPackageJson: false })
  assert.deepEqual(oxfmtConfig({ lineWidth: 120, "javascript.enabled": false }), { lineWidth: 120, jsdoc, "javascript.enabled": false })
})

test("shared TypeScript options reach both programs, per-program ones only theirs", () => {
  const { gs, html, watchOptions, fast } = typescriptConfig({ noUnusedLocals: true, "html.target": "esnext", watchFile: "usefsevents", fast: true })
  assert.equal(gs.noUnusedLocals, true)
  assert.equal(html.noUnusedLocals, true)
  assert.equal(gs.target, "es2020")
  assert.equal(html.target, "esnext")
  assert.deepEqual(watchOptions, { watchFile: "usefsevents" })
  assert.equal(fast, true)
})
