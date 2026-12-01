import assert from "node:assert/strict"
import { test } from "node:test"
import { runFormatters } from "../src/format.ts"

test("prettier formats with default options and returns a patch", async () => {
  const [result] = await runFormatters("Code.gs", "function  a(){return {b:1}}")
  assert.ok(result?.ok, !result?.ok ? result?.error : "")
  assert.equal(result.value.output, "function a() {\n  return { b: 1 };\n}\n")
  assert.match(result.value.patch, /^\+function a\(\) \{$/m)
})
