// Pure status and notice texts for the editor toolbar, the popup and the toasts, kept apart to be tested without a DOM.
import { Severity, type FileMarkers } from "./markers.ts"
import type { GasFile } from "./shared.ts"

export type Problems = {
  errors: number
  warnings: number
  /** The files with errors or warnings, in project order. */
  files: { name: string; count: number }[]
  /** Problems in no file of the project (a broken tsconfig from the settings), which only the console shows. */
  elsewhere: number
}
/** `problems` is the last check's, kept while the next one runs; `error` is set when the last check failed. */
export type CheckStatus = { running: boolean; problems?: Problems; error?: string }
export type Notice = { text: string; error?: boolean }
export type FormatOutcome =
  | { kind: "formatted" | "unchanged"; name: string }
  | { kind: "skipped"; reason: string }
  | { kind: "failed"; error: string }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export const summarize = (files: GasFile[], marked: FileMarkers[], elsewhere: number): Problems => {
  const names = new Map(files.map(f => [f.uri, f.name]))
  const counted = marked.map(({ uri, markers }) => ({
    name: names.get(uri) ?? uri,
    errors: markers.filter(m => m.severity === Severity.error).length,
    warnings: markers.filter(m => m.severity === Severity.warning).length,
  }))
  return {
    errors: counted.reduce((n, f) => n + f.errors, 0),
    warnings: counted.reduce((n, f) => n + f.warnings, 0),
    files: counted.flatMap(({ name, errors, warnings }) => (errors + warnings ? [{ name, count: errors + warnings }] : [])),
    elsewhere,
  }
}

/** The first line of an error, or what to do about it when gas-ide was updated or reloaded under the open tab. */
export const describeError = (error: string) =>
  /Extension context invalidated/i.test(error) ? "gas-ide was updated or reloaded; reload this page to use it again" : (error.split("\n")[0] ?? error)

export const problemsText = ({ errors, warnings, elsewhere }: Problems) => {
  const inFiles = errors + warnings ? [errors && plural(errors, "error"), warnings && plural(warnings, "warning")].filter(Boolean).join(", ") : "No problems"
  return elsewhere ? `${inFiles}, and ${elsewhere} outside the project's files (see the console)` : inFiles
}

/** The toolbar's short label: icons and counts, with words only where there's nothing to count. */
export const badge = ({ running, problems, error }: CheckStatus) => {
  if (error && !running) return { tone: "error", text: "Check failed" } as const
  if (!problems) return { tone: "idle", text: running ? "Checking…" : "Not checked" } as const
  const { errors, warnings, elsewhere } = problems
  if (!errors && !warnings)
    return elsewhere ? ({ tone: "warnings", text: `⚠ ${elsewhere} elsewhere` } as const) : ({ tone: "ok", text: "No problems" } as const)
  const text = [errors && `✕ ${errors}`, warnings && `⚠ ${warnings}`].filter(Boolean).join("  ")
  return { tone: errors ? "errors" : "warnings", text } as const
}

/** Whether clicking the badge goes to the next problem; otherwise it checks the project (again). */
export const nextOnClick = ({ running, problems, error }: CheckStatus) =>
  !(error && !running) && !!problems && problems.errors + problems.warnings > 0

/** The toolbar badge's tooltip, which says what clicking it does. */
export const statusTitle = (status: CheckStatus, checkKeys?: string) => {
  const { running, problems, error } = status
  const keys = checkKeys ? ` (${checkKeys})` : ""
  if (error && !running) return `The last type-check failed: ${describeError(error)}. Click to try again${keys}.`
  if (!problems) return running ? "Type-checking the project…" : `Not type-checked yet. Click to check the project${keys}.`
  const where = problems.files.map(f => `${f.name} (${f.count})`).join(", ")
  const text = problemsText(problems) + (where ? ` in ${where}` : "")
  return `${text}${running ? ". Checking again…" : "."} ${nextOnClick(status) ? "Click for the next one (F8)." : `Click to check again${keys}.`}`
}

/** What to tell after formatting; nothing when a save found the file formatted already, which is the usual case. */
export const formatNotice = (outcome: FormatOutcome, onSave = false): Notice | undefined => {
  switch (outcome.kind) {
    case "formatted":
      return { text: `Formatted ${outcome.name}` }
    case "unchanged":
      return onSave ? undefined : { text: `${outcome.name} is formatted already` }
    case "skipped":
      return { text: `Not formatted: ${outcome.reason}` }
    case "failed":
      return { text: `Couldn't format${onSave ? ", saved as it was" : ""}: ${describeError(outcome.error)}`, error: true }
  }
}
