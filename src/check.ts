import { SCRIPTLET, type GasFile } from "./shared.ts"

const common = { allowJs: true, checkJs: true, strict: true, noEmit: true, skipLibCheck: true }

// TS 7 defaults `types` to [], so each program names its @types package; both resolve through the in-memory
// /node_modules/@types path. Apps Script's V8 runtime has no DOM, so `lib` stays ES-only.
export const tsconfig = {
  compilerOptions: { ...common, target: "es2020", lib: ["es2020"], types: ["google-apps-script"] },
  include: ["src/**/*.js"],
}

// HtmlService pages run in the user's browser: DOM and the google.script client API, none of the server services.
// Every page is its own module, so two pages that each declare a top-level `const form` don't collide.
export const htmlTsconfig = {
  compilerOptions: {
    ...common,
    target: "es2022",
    lib: ["es2022", "dom", "dom.iterable"],
    types: ["google.script.client-side"],
    moduleDetection: "force",
  },
  include: ["html"],
}

export const args = ["-p", "/tsconfig.json"]
export const htmlArgs = ["-p", "/tsconfig.html.json"]

/** What a printing scriptlet becomes in a page's script; same length as `<?=`, so it fits in every one. */
const VALUE = "_gs"
const SCRIPTLET_DECL = `/** Whatever a printing scriptlet (<?= ?>, <?!= ?>) outputs. */\ndeclare const ${VALUE}: any\n`

/**
 * .gs files share one global scope, which matches TS treating every module-less .js file as a global script.
 * Pages get their own directory, since `Code.gs` and `Code.html` can coexist.
 */
export const pathOf = ({ name, language }: Pick<GasFile, "name" | "language">) =>
  language === "html" ? `/html/${name.replace(/\.html$/, "")}.js` : `/src/${name.replace(/\.(gs|js)$/, "")}.js`

export const isHtmlScript = (path: string) => path.startsWith("/html/") && path.endsWith(".js")

const blank = (s: string) => s.replace(/[^\n]/g, " ")
const SCRIPTLETS = new RegExp(SCRIPTLET, "g")
// Comments are matched only to be skipped, so a commented-out <script> isn't checked.
const BLOCKS = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
const isJs = (attrs: string) =>
  !/(?:^|\s)src\s*=/i.test(attrs) &&
  /^(?:(?:text|application)\/(?:java|ecma)script|module)?$/i.test(/(?:^|\s)type\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] ?? "")

/**
 * A page's inline JS at the same line and column as in the .html file, with everything else blanked, so diagnostics
 * need no mapping. Printing scriptlets become an `any` value and the others blank space. "" when there's no script.
 */
export const htmlScript = (html: string) => {
  const masked = html.replace(SCRIPTLETS, s => (/^<\?!?=/.test(s) ? VALUE + blank(s.slice(VALUE.length)) : blank(s)))
  let js = ""
  for (const m of masked.matchAll(BLOCKS)) {
    const [whole, attrs = "", code] = m
    if (code === undefined || !isJs(attrs)) continue
    const start = m.index + whole.indexOf(">") + 1
    // A `;` where the previous </script> was: separate blocks are separate scripts, so ASI must not join them.
    js += (js ? `;${blank(masked.slice(js.length + 1, start))}` : blank(masked.slice(0, start))) + code
  }
  return js && js + blank(masked.slice(js.length))
}

const sources = (files: GasFile[]) =>
  files.flatMap(f => {
    if (f.language === "javascript") return [[pathOf(f), f.text]]
    const js = f.language === "html" ? htmlScript(f.text) : ""
    return js ? [[pathOf(f), js]] : []
  })

export const projectFiles = (files: GasFile[], types: Record<string, string>) => ({
  ...types,
  "/tsconfig.json": JSON.stringify(tsconfig),
  "/tsconfig.html.json": JSON.stringify(htmlTsconfig),
  "/html/scriptlets.d.ts": SCRIPTLET_DECL,
  ...Object.fromEntries(sources(files)),
})
