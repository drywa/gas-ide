import { createFromWasmModule } from "@dprint/formatter"
import { createPatch } from "diff"
import { errorText, timed, type FormatResult, type GasFile, type Outcome } from "./shared.ts"
import { formatExtensions } from "./snapshot.ts"

export type Format = (text: string, language: string) => string

// Like Apps Script, a scriptlet ends at the first `?>` (a lazy `[\s\S]*?` could stretch to a later one to reach `$`).
const scriptlet = String.raw`<\?(?:[^?]|\?(?!>))*\?>`
const SCRIPTLETS = new RegExp(scriptlet, "g")
const MASKABLE = new RegExp(String.raw`^([ \t]*)(${scriptlet})([ \t]*)$|${scriptlet}`, "gm")

/**
 * HTML parsers end `<?` at the first `>`, so `<? items.forEach(i => { ?>` would be split and reflowed. Scriptlets are
 * swapped for tokens every embedded language accepts: a comment when alone on its line outside a tag (so JS doesn't
 * get a `;` after `<? if (x) { ?>`), an identifier otherwise (inline, or an attribute in a wrapped tag). Any token that
 * doesn't come back exactly once, or scriptlets coming back in a different order, fails the format instead of
 * returning changed code.
 */
const withScriptlets = (text: string, format: (masked: string) => string) => {
  let prefix = "gas"
  while (text.includes(prefix)) prefix += "_"
  const tokens: [token: string, scriptlet: string][] = []
  const masked = text.replace(
    MASKABLE,
    (match: string, lead: string | undefined, alone: string | undefined, trail: string, offset: number) => {
      const original = alone ?? match
      // Same width as the scriptlet's first line in both forms, or a wrapped scriptlet would unwrap on the next format.
      const width = original.replace(/\n[\s\S]*/, "").length
      const id = `${prefix}${tokens.length}_`
      const inTag = /<[a-zA-Z][^<>]*$/.test(text.slice(0, offset).replace(SCRIPTLETS, ""))
      const token = alone && !inTag ? `/*${id.padEnd(width - 4, "_")}*/` : id.padEnd(width, "_")
      tokens.push([token, original])
      return alone ? `${lead}${token}${trail}` : token
    },
  )
  const output = tokens.reduce((out, [token, original]) => {
    if (out.split(token).length !== 2) throw new Error(`a scriptlet would not survive formatting: ${original}`)
    return out.replace(token, () => original)
  }, format(masked))
  if (JSON.stringify(output.match(SCRIPTLETS)) !== JSON.stringify(text.match(SCRIPTLETS)))
    throw new Error("formatting would reorder scriptlets")
  return output
}

/**
 * oxfmt's Rust core (oxc_formatter), built to wasm as dprint-plugin-oxc. The module has no imports, so no WASI shim.
 * `lineWidth: 80` keeps the Prettier-compatible output we validated against; oxfmt's own default is 100.
 */
export const oxfmt = (module: WebAssembly.Module): Format => {
  const create = () => {
    const formatter = createFromWasmModule(module)
    formatter.setConfig({ lineWidth: 80 }, {})
    return formatter
  }
  let formatter = create()
  const run = (fileText: string, ext: string) => {
    try {
      return formatter.formatText({ filePath: `file.${ext}`, fileText })
    } catch (e) {
      // A stack overflow or trap mid-call (panic = "abort") leaves the instance poisoned: every later call traps.
      if (e instanceof RangeError || e instanceof WebAssembly.RuntimeError) formatter = create()
      throw e
    }
  }
  return (text, language) => {
    const ext = formatExtensions[language]
    if (!ext) throw new Error(`no formatter for ${language}`)
    return ext === "html" ? withScriptlets(text, masked => run(masked, ext)) : run(text, ext)
  }
}

export const runFormat = async (file: GasFile, load: () => Format | Promise<Format>): Promise<Outcome<FormatResult>> => {
  try {
    const [format, loadMs] = await timed(load)
    const [output, ms] = await timed(() => format(file.text, file.language))
    return { ok: true, value: { ms, loadMs, changed: output !== file.text, patch: createPatch(file.name, file.text, output), output } }
  } catch (e) {
    return { ok: false, error: errorText(e) }
  }
}
