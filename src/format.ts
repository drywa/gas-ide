import { createPatch } from "diff"
import * as babel from "prettier/plugins/babel"
import * as estree from "prettier/plugins/estree"
import { format } from "prettier/standalone"
import { errorText, round, type FormatResult, type Outcome } from "./shared.ts"

// Prettier defaults (printWidth 80). An oxfmt entry needs `printWidth: 80` to match, since oxfmt defaults to 100.
export const formatters: Record<string, (text: string) => Promise<string>> = {
  prettier: text => format(text, { parser: "babel", plugins: [babel, estree] }),
}

export const runFormatters = (name: string, text: string) =>
  Promise.all(
    Object.entries(formatters).map(async ([formatter, run]): Promise<Outcome<FormatResult>> => {
      const start = performance.now()
      try {
        const output = await run(text)
        const ms = round(performance.now() - start)
        return { ok: true, value: { name: formatter, ms, changed: output !== text, patch: createPatch(name, text, output), output } }
      } catch (e) {
        return { ok: false, error: `${formatter}: ${errorText(e)}` }
      }
    }),
  )
