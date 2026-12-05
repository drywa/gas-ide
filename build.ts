import { build, type BuildOptions } from "esbuild"
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

const TYPES = ["google-apps-script", "google.script.client-side"].map(name => `node_modules/@types/${name}`)

/** The @types packages as an in-memory file map, keyed by the path tsrs resolves each tsconfig's `types` to. */
export const gasTypes = async () =>
  Object.fromEntries(
    (
      await Promise.all(
        TYPES.map(async types => {
          const dir = join(import.meta.dirname, types)
          const names = (await readdir(dir, { recursive: true })).filter(f => f.endsWith(".d.ts") || f === "package.json")
          return Promise.all(names.map(async f => [`/${types}/${f}`, await readFile(join(dir, f), "utf8")] as const))
        }),
      )
    ).flat(),
  )

if (import.meta.main) {
  await rm("dist", { recursive: true, force: true })
  // CSS imported by a script is its text, for the editor toolbar's shadow root.
  const common: BuildOptions = { bundle: true, outdir: "dist", target: "chrome116", sourcemap: "linked", logLevel: "info", loader: { ".css": "text" } }
  await Promise.all([
    build({ ...common, format: "iife", entryPoints: ["src/background.ts", "src/content.ts", "src/injector.ts", "src/offscreen.ts", "src/options.ts", "src/popup.ts"] }),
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
