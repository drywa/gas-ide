import { tsc } from "@tsrs/wasm"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { gasTypes } from "../build.ts"
import { args, projectFiles } from "../src/check.ts"

const fixture = async (name: string, i: number) => ({
  id: `file_${i + 1}`,
  name,
  uri: `test://${name}`,
  language: "javascript",
  text: await readFile(new URL(`fixtures/${name}`, import.meta.url), "utf8"),
})

test("GAS globals resolve through the in-memory @types and real errors are reported", async () => {
  const files = await Promise.all(["Code.gs", "Util.gs"].map(fixture))
  const result = await tsc(args, { files: projectFiles(files, await gasTypes()), diagnostics: "json" })
  const found = (result.diagnostics ?? []).map(d => `${d.fileName}:${(d.startPosition?.line ?? -1) + 1} TS${d.code}`)

  assert.equal(result.stderr, "")
  assert.deepEqual(found.sort(), ["/src/Code.js:10 TS2554", "/src/Code.js:12 TS2584"])
})
