import { createFromWasmModule } from "@dprint/formatter"
import { createPatch, diffLines } from "diff"
import { oxfmtConfig } from "./settings-oxfmt.ts"
import { SCRIPTLET, errorText, timed, type Edit, type FormatResult, type GasFile, type Outcome } from "./shared.ts"
import { formatExtensions } from "./snapshot.ts"

type Config = Record<string, unknown>
export type Format = (text: string, language: string, config?: Config) => string

const SCRIPTLETS = new RegExp(SCRIPTLET, "g")
const MASKABLE = new RegExp(String.raw`^([ \t]*)(${SCRIPTLET})([ \t]*)$|${SCRIPTLET}`, "gm")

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
 * `config` is the plugin config (`oxfmtConfig`); dprint ignores invalid values, so any it reports fail the format.
 */
export const oxfmt = (module: WebAssembly.Module): Format => {
  let formatter = createFromWasmModule(module)
  let applied: string | undefined
  const configure = (config: Config) => {
    const key = JSON.stringify(config)
    if (key === applied) return
    applied = undefined
    formatter.setConfig({}, config)
    const problems = formatter.getConfigDiagnostics()
    if (problems.length) throw new Error(`invalid oxfmt settings: ${problems.map(p => `${p.propertyName}: ${p.message}`).join("; ")}`)
    applied = key
  }
  const run = (fileText: string, ext: string, config: Config) => {
    try {
      configure(config)
      return formatter.formatText({ filePath: `file.${ext}`, fileText })
    } catch (e) {
      // A stack overflow or trap mid-call (panic = "abort") leaves the instance poisoned: every later call traps.
      if (e instanceof RangeError || e instanceof WebAssembly.RuntimeError) {
        formatter = createFromWasmModule(module)
        applied = undefined
      }
      throw e
    }
  }
  return (text, language, config = oxfmtConfig({})) => {
    const ext = formatExtensions[language]
    if (!ext) throw new Error(`no formatter for ${language}`)
    return ext === "html" ? withScriptlets(text, masked => run(masked, ext, config)) : run(text, ext, config)
  }
}

/** Line-level edits from `before` to `after`; each run of removed and added lines becomes one replacement. */
export const editsBetween = (before: string, after: string) => {
  const edits: Edit[] = []
  let offset = 0
  for (const { added, removed, value } of diffLines(before, after)) {
    if (!added && !removed) {
      offset += value.length
      continue
    }
    const last = edits.at(-1)
    const edit = last && last.offset + last.length === offset ? last : edits[edits.push({ offset, length: 0, text: "" }) - 1]!
    if (added) edit.text += value
    else {
      edit.length += value.length
      offset += value.length
    }
  }
  return edits
}

export const runFormat = async (file: GasFile, load: () => Format | Promise<Format>, config?: Config): Promise<Outcome<FormatResult>> => {
  try {
    const [format, loadMs] = await timed(load)
    const [output, ms] = await timed(() => format(file.text, file.language, config))
    const changed = output !== file.text
    const patch = createPatch(file.name, file.text, output)
    return { ok: true, value: { ms, loadMs, changed, patch, output, edits: editsBetween(file.text, output) } }
  } catch (e) {
    return { ok: false, error: errorText(e) }
  }
}
