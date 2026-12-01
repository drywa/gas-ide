import { build, type BuildOptions } from "esbuild"
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

const TYPES = "node_modules/@types/google-apps-script"

/** @types/google-apps-script as an in-memory file map, keyed by the path tsrs resolves `types: ["google-apps-script"]` to. */
export const gasTypes = async () => {
  const dir = join(import.meta.dirname, TYPES)
  const names = (await readdir(dir, { recursive: true })).filter(f => f.endsWith(".d.ts") || f === "package.json")
  return Object.fromEntries(
    await Promise.all(names.map(async f => [`/${TYPES}/${f}`, await readFile(join(dir, f), "utf8")] as const)),
  )
}

if (import.meta.main) {
  await rm("dist", { recursive: true, force: true })
  const common: BuildOptions = { bundle: true, outdir: "dist", target: "chrome116", sourcemap: "linked", logLevel: "info" }
  await Promise.all([
    build({ ...common, format: "iife", entryPoints: ["src/background.ts", "src/content.ts", "src/injector.ts", "src/offscreen.ts"] }),
    build({ ...common, format: "esm", entryPoints: ["src/check.worker.ts", "src/format.worker.ts"] }),
  ])
  await Promise.all([
    cp("public", "dist", { recursive: true }),
    cp("manifest.json", "dist/manifest.json"),
    cp("node_modules/@tsrs/wasm/tsrs.wasm", "dist/tsrs.wasm"),
    cp("node_modules/@dprint/oxc/plugin.wasm", "dist/oxfmt.wasm"),
    writeFile("dist/gas-types.json", JSON.stringify(await gasTypes())),
  ])
}
