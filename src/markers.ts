// Pure diagnostics -> Monaco markers, kept out of the MAIN-world injector so it can be tested without Monaco.
import type { Diagnostic } from "@tsrs/wasm"
import { pathOf } from "./check.ts"
import type { GasFile } from "./shared.ts"

export const OWNER = "gas-ide"

/** monaco.MarkerSeverity; the values are fixed in Monaco's API. */
export const Severity = { hint: 1, info: 2, warning: 4, error: 8 } as const
/** By tsrs category (warning, error, suggestion, message). */
const SEVERITY = { 0: Severity.warning, 1: Severity.error, 2: Severity.hint, 3: Severity.info } as const
/** monaco.MarkerTag */
const UNNECESSARY = 1
const DEPRECATED = 2

type Range = { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
/** `resource` is a model URI as a string; the injector swaps in the model's Uri object. */
export type Related = Range & { resource: string; message: string }
export type Marker = Range & {
  severity: number
  message: string
  code: string
  source: string
  tags?: number[]
  relatedInformation?: Related[]
}
/** `markers` replaces whatever gas-ide showed in that file before, so [] clears it. */
export type FileMarkers = { uri: string; version?: number; markers: Marker[] }

/** The languages check.ts type-checks: .gs files and pages' inline scripts. */
export const isChecked = ({ language }: Pick<GasFile, "language">) => language === "javascript" || language === "html"

/** Diagnostic positions are 0-based; Monaco's are 1-based. */
const rangeOf = ({ startPosition: start, endPosition: end = start }: Diagnostic): Range | undefined =>
  start && end && { startLineNumber: start.line + 1, startColumn: start.character + 1, endLineNumber: end.line + 1, endColumn: end.character + 1 }

/** The message with its chain of explanations below it, indented by depth, like tsc prints it. */
const messageOf = (d: Diagnostic, depth = 0): string =>
  ["  ".repeat(depth) + d.text, ...(d.messageChain ?? []).map(c => messageOf(c, depth + 1))].join("\n")

/**
 * Markers for every checked file of the snapshot, so files without problems are cleared too. `unmapped` are the
 * diagnostics that belong to no file of the project (a broken tsconfig, a lib .d.ts), which only the console shows.
 */
export const toMarkers = (files: GasFile[], diagnostics: Diagnostic[]) => {
  const checked = files.filter(isChecked)
  const uris = new Map(checked.map(f => [pathOf(f), f.uri]))
  const located = (d: Diagnostic) => {
    const uri = uris.get(d.fileName ?? "")
    const range = rangeOf(d)
    return uri && range ? { uri, range } : undefined
  }
  const marker = (d: Diagnostic, range: Range): Marker => {
    const tags = [d.reportsUnnecessary && UNNECESSARY, d.reportsDeprecated && DEPRECATED].filter(t => typeof t === "number")
    const relatedInformation = (d.relatedInformation ?? []).flatMap(r => {
      const at = located(r)
      return at ? [{ ...at.range, resource: at.uri, message: messageOf(r) }] : []
    })
    return {
      ...range,
      severity: SEVERITY[d.category] ?? SEVERITY[1],
      message: messageOf(d),
      code: String(d.code),
      source: "tsrs",
      ...(tags.length && { tags }),
      ...(relatedInformation.length && { relatedInformation }),
    }
  }
  const markers = new Map(checked.map(f => [f.uri, [] as Marker[]]))
  const unmapped: Diagnostic[] = []
  for (const d of diagnostics) {
    const at = located(d)
    if (at) markers.get(at.uri)?.push(marker(d, at.range))
    else unmapped.push(d)
  }
  return {
    files: checked.map(({ uri, version }): FileMarkers => ({ uri, version, markers: markers.get(uri) ?? [] })),
    unmapped,
  }
}
