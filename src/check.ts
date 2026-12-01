import type { GasFile } from "./shared.ts"

// TS 7 defaults `types` to [], so @types/google-apps-script must be named explicitly; it resolves through the
// in-memory /node_modules/@types path. Apps Script's V8 runtime has no DOM, so `lib` stays ES-only.
export const tsconfig = {
  compilerOptions: {
    allowJs: true,
    checkJs: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: "es2020",
    lib: ["es2020"],
    types: ["google-apps-script"],
  },
  include: ["src/**/*.js"],
}

export const args = ["-p", "/tsconfig.json"]

/** .gs files share one global scope, which matches TS treating every module-less .js file as a global script. */
export const pathOf = (name: string) => `/src/${name.replace(/\.(gs|js)$/, "")}.js`

export const projectFiles = (files: GasFile[], types: Record<string, string>) => ({
  ...types,
  "/tsconfig.json": JSON.stringify(tsconfig),
  ...Object.fromEntries(files.map(f => [pathOf(f.name), f.text])),
})
