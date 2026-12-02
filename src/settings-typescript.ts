// TypeScript's compiler and watch options (from `tsc --all` of TypeScript 7.0.2), plus tsrs's own. gas-ide runs two
// programs: .gs files against Apps Script's server runtime, and pages' inline scripts against the browser. Both get
// the shared options; target, lib, types and moduleDetection are set per program.
import { bool, effective, explicit, fieldsOf, json, list, num, oneOf, str, type Field, type Section, type Values } from "./settings.ts"

const TARGETS = ["es2015", "es2016", "es2017", "es2018", "es2019", "es2020", "es2021", "es2022", "es2023", "es2024", "es2025", "esnext"]
// `a/b` pairs are aliases.
const LIBS = `es5, es6/es2015, es7/es2016, es2017, es2018, es2019, es2020, es2021, es2022, es2023, es2024, es2025, esnext,
dom, dom.iterable, dom.asynciterable, webworker, webworker.importscripts, webworker.iterable, webworker.asynciterable,
scripthost, es2015.core, es2015.collection, es2015.generator, es2015.iterable, es2015.promise, es2015.proxy,
es2015.reflect, es2015.symbol, es2015.symbol.wellknown, es2016.array.include, es2016.intl, es2017.arraybuffer,
es2017.date, es2017.object, es2017.sharedmemory, es2017.string, es2017.intl, es2017.typedarrays, es2018.asyncgenerator,
es2018.asynciterable/esnext.asynciterable, es2018.intl, es2018.promise, es2018.regexp, es2019.array, es2019.object,
es2019.string, es2019.symbol/esnext.symbol, es2019.intl, es2020.bigint/esnext.bigint, es2020.date, es2020.promise,
es2020.sharedmemory, es2020.string, es2020.symbol.wellknown, es2020.intl, es2020.number, es2021.promise, es2021.string,
es2021.weakref/esnext.weakref, es2021.intl, es2022.array, es2022.error, es2022.intl, es2022.object, es2022.string,
es2022.regexp, es2023.array, es2023.collection, es2023.intl, es2024.arraybuffer, es2024.collection,
es2024.object/esnext.object, es2024.promise, es2024.regexp/esnext.regexp, es2024.sharedmemory,
es2024.string/esnext.string, es2025.collection, es2025.float16/esnext.float16, es2025.intl,
es2025.iterator/esnext.iterator, es2025.promise/esnext.promise, es2025.regexp, esnext.array, esnext.collection,
esnext.date, esnext.decorators, esnext.disposable, esnext.error, esnext.intl, esnext.sharedmemory, esnext.temporal,
esnext.typedarrays, decorators, decorators.legacy`.split(/[\s,/]+/)
const TYPES = ["google-apps-script", "google.script.client-side"]

const NO_MODULES = "Apps Script files are plain scripts sharing one global scope; they can't import anything, so this has no effect."
const NO_EMIT = "gas-ide only type-checks (noEmit), so emit options have no effect."
const NO_PROJECTS = "gas-ide checks one in-memory program at a time, with no project references or build cache, so this has no effect."
const NO_OUTPUT = "gas-ide reads tsc's diagnostics, not what it prints, so this has no effect."
const NO_FILES = "This writes into tsc's in-memory file system, which gas-ide throws away, so it has no effect."
const EDITOR_ONLY = "Only the TypeScript language server uses this, and gas-ide doesn't run one, so it has no effect."
const NO_JSX = "Apps Script doesn't support JSX, so this has no effect."
const NO_WATCH = "gas-ide never runs tsc in watch mode, so this has no effect."
const REMOVED = "TypeScript 7 removed this option, so setting it is a config error (TS5102)."
const FALSE_REMOVED = `${NO_MODULES} TypeScript 7 also removed false, so turning it off is a config error (TS5108).`
const STRICT = "true, unless strict is false"
const NOT_TYPES =
  "Only google-apps-script and google.script.client-side are bundled: other packages won't resolve, and dropping these " +
  "loses the Apps Script globals."

const scoped = (scope: Field["scope"], fields: Field[]) =>
  fields.map(f => ({ ...f, scope, ...(scope === "gs" || scope === "html" ? { id: `${scope}.${f.key}` } : {}) }))

const program = (scope: "gs" | "html", presets: { target: string; lib: string[]; moduleDetection?: string }, warnings: { target?: string; lib: string; moduleDetection: string }) =>
  scoped(scope, [
    oneOf("target", TARGETS, "Set the JavaScript language version for emitted JavaScript and include compatible library declarations.", {
      default: "es2025",
      preset: presets.target,
      warning: warnings.target,
    }),
    list("lib", "Specify a set of bundled library declaration files that describe the target runtime environment.", {
      values: LIBS,
      preset: presets.lib,
      warning: warnings.lib,
    }),
    list("types", "Specify type package names to be included without being referenced in a source file.", {
      values: TYPES,
      // TS 7 defaults `types` to [], so each program names its @types package; both resolve through the in-memory
      // /node_modules/@types path.
      preset: [scope === "gs" ? TYPES[0] : TYPES[1]],
      warning: NOT_TYPES,
    }),
    oneOf(
      "moduleDetection",
      ["auto", "legacy", "force"],
      "Control what method is used to detect module-format JS files. auto treats files with imports, exports, " +
        "import.meta, jsx (with jsx: react-jsx), or esm format (with module: node16+) as modules.",
      { default: "auto", preset: presets.moduleDetection, warning: warnings.moduleDetection },
    ),
  ])

export const typescript: Section = {
  id: "typescript",
  title: "TypeScript",
  doc:
    "The type checker (tsrs, a Rust port of TypeScript 7, built to wasm). .gs files are checked as JavaScript (allowJs + " +
    "checkJs), so options for TypeScript syntax, emit, modules and projects do nothing; they're listed with a warning.",
  preview: values => {
    const { gs, html, watchOptions, fast } = typescriptConfig(values)
    return { "tsconfig.json (.gs)": { compilerOptions: gs, watchOptions }, "tsconfig.html.json (pages)": { compilerOptions: html, watchOptions }, fast }
  },
  groups: [
    {
      title: "tsrs",
      fields: scoped("tsrs", [
        bool(
          "fast",
          "tsrs's fast preset (--fast): adaptive checker counts, extra caches and memory optimizations, with the same " +
            "checking options. It doesn't follow TypeScript's checker assignment, so diagnostics that depend on checker " +
            "or file order can differ. The wasm build stays single-threaded either way.",
        ),
      ]),
    },
    {
      title: "Type checking",
      fields: [
        bool("strict", "Enable all strict type-checking options.", { default: true, preset: true }),
        bool("noImplicitAny", "Enable error reporting for expressions and declarations with an implied 'any' type.", { defaultText: STRICT }),
        bool("strictNullChecks", "When type checking, take into account 'null' and 'undefined'.", { defaultText: STRICT }),
        bool("strictFunctionTypes", "When assigning functions, check to ensure parameters and the return values are subtype-compatible.", {
          defaultText: STRICT,
        }),
        bool("strictBindCallApply", "Check that the arguments for 'bind', 'call', and 'apply' methods match the original function.", {
          defaultText: STRICT,
        }),
        bool("strictPropertyInitialization", "Check for class properties that are declared but not set in the constructor.", {
          defaultText: STRICT,
        }),
        bool("strictBuiltinIteratorReturn", "Built-in iterators are instantiated with a 'TReturn' type of 'undefined' instead of 'any'.", {
          defaultText: STRICT,
        }),
        bool("noImplicitThis", "Enable error reporting when 'this' is given the type 'any'.", { defaultText: STRICT }),
        bool("useUnknownInCatchVariables", "Default catch clause variables as 'unknown' instead of 'any'.", { defaultText: STRICT }),
        bool("alwaysStrict", "Ensure 'use strict' is always emitted.", {
          default: true,
          warning: "TypeScript 7 removed alwaysStrict: false, so turning it off is a config error (TS5108).",
        }),
        bool(
          "allowUnreachableCode",
          "Disable error reporting for unreachable code. Unset, it's only an editor suggestion, which tsc doesn't report; false makes it an error.",
          { defaultText: "unset" },
        ),
        bool(
          "allowUnusedLabels",
          "Disable error reporting for unused labels. Unset, it's only an editor suggestion, which tsc doesn't report; false makes it an error.",
          { defaultText: "unset" },
        ),
        bool("exactOptionalPropertyTypes", "Interpret optional property types as written, rather than adding 'undefined'."),
        bool("noFallthroughCasesInSwitch", "Enable error reporting for fallthrough cases in switch statements."),
        bool("noImplicitOverride", "Ensure overriding members in derived classes are marked with an override modifier."),
        bool("noImplicitReturns", "Enable error reporting for codepaths that do not explicitly return in a function."),
        bool("noPropertyAccessFromIndexSignature", "Enforces using indexed accessors for keys declared using an indexed type."),
        bool("noUncheckedIndexedAccess", "Add 'undefined' to a type when accessed using an index."),
        bool("noUnusedLocals", "Enable error reporting when local variables aren't read."),
        bool("noUnusedParameters", "Raise an error when a function parameter isn't read."),
        bool("stableTypeOrdering", "Ensure types are ordered stably and deterministically across compilations.", { default: true }),
        bool("deduplicatePackages", "Deduplicate packages with the same name and version.", {
          default: true,
          warning: "The bundled @types have no duplicate packages, so this has no effect.",
        }),
      ],
    },
    {
      title: ".gs files (Apps Script runtime)",
      doc: "The server-side program: Apps Script's V8 runtime, with its services and no DOM.",
      fields: program(
        "gs",
        { target: "es2020", lib: ["es2020"] },
        {
          target: "es2020 is what gas-ide assumes Apps Script's V8 runtime supports; a newer target lets code type-check that fails when it runs.",
          lib: "Matches Apps Script's V8 runtime, which has no DOM; newer ES versions or dom let code type-check that fails when it runs.",
          moduleDetection:
            "Apps Script runs every .gs file in one global scope. force makes each file its own module, so functions " +
            "from other files are reported as missing.",
        },
      ),
    },
    {
      title: "HTML pages (browser)",
      doc: "The inline <script>s of HtmlService pages: the user's browser, with the DOM and google.script.",
      fields: program(
        "html",
        { target: "es2022", lib: ["es2022", "dom", "dom.iterable"], moduleDetection: "force" },
        {
          lib: "Pages run in the user's browser; without dom, document, window and the rest of the DOM are reported as missing.",
          moduleDetection:
            "Each page is checked as its own module, so two pages can declare the same top-level const. Otherwise " +
            "they're one global scope and those are reported as redeclarations.",
        },
      ),
    },
    {
      title: "Language and environment",
      fields: [
        bool("useDefineForClassFields", "Emit ECMAScript-standard-compliant class fields.", { defaultText: "true for ES2022 and above, including ESNext" }),
        bool("noLib", "Disable including any library files, including the default lib.d.ts.", {
          warning: "Removes the ES and DOM declarations, so almost everything is reported as missing.",
        }),
        bool("libReplacement", "Enable lib replacement.", {
          warning: "Lib replacement looks for @typescript/lib-* packages, which aren't bundled, so this has no effect.",
        }),
        bool("experimentalDecorators", "Enable experimental support for legacy experimental decorators.", {
          warning: "Decorators aren't valid JavaScript in Apps Script, so this has no effect.",
        }),
        bool("emitDecoratorMetadata", "Emit design-type metadata for decorated declarations in source files.", { warning: NO_EMIT }),
        oneOf("jsx", ["preserve", "react-native", "react-jsx", "react-jsxdev", "react"], "Specify what JSX code is generated.", {
          defaultText: "unset",
          warning: NO_JSX,
        }),
        str("jsxFactory", "Specify the JSX factory function used when targeting React JSX emit, e.g. 'React.createElement' or 'h'.", {
          default: "React.createElement",
          warning: NO_JSX,
        }),
        str("jsxFragmentFactory", "Specify the JSX Fragment reference used for fragments when targeting React JSX emit e.g. 'React.Fragment' or 'Fragment'.", {
          default: "React.Fragment",
          warning: NO_JSX,
        }),
        str("jsxImportSource", "Specify module specifier used to import the JSX factory functions when using 'jsx: react-jsx*'.", {
          default: "react",
          warning: NO_JSX,
        }),
        str("reactNamespace", "Specify the object invoked for 'createElement'. This only applies when targeting 'react' JSX emit.", {
          default: "React",
          warning: NO_JSX,
        }),
      ],
    },
    {
      title: "JavaScript support",
      fields: [
        bool("allowJs", "Allow JavaScript files to be a part of your program. Use the 'checkJs' option to get errors from these files.", {
          defaultText: "false, unless checkJs is set",
          preset: true,
          warning: "gas-ide checks .gs files and page scripts as .js files; without this there's nothing left to check.",
        }),
        bool("checkJs", "Enable error reporting in type-checked JavaScript files.", {
          preset: true,
          warning: "Every file gas-ide checks is JavaScript; without this only syntax errors are reported.",
        }),
        num("maxNodeModuleJsDepth", "Specify the maximum folder depth used for checking JavaScript files from 'node_modules'. Only applicable with 'allowJs'.", {
          default: 0,
          min: 0,
          warning: NO_MODULES,
        }),
      ],
    },
    {
      title: "Output formatting",
      fields: [
        bool("noErrorTruncation", "Disable truncating types in error messages."),
        bool("pretty", "Enable color and formatting in TypeScript's output to make compiler errors easier to read.", {
          default: true,
          warning: "gas-ide asks tsc for JSON diagnostics, so terminal formatting has no effect.",
        }),
        bool("preserveWatchOutput", "Disable wiping the console in watch mode.", { warning: NO_WATCH }),
      ],
    },
    {
      title: "Completeness",
      fields: [
        bool("skipLibCheck", "Skip type checking all .d.ts files.", {
          preset: true,
          warning:
            "Without it every check also type-checks the bundled @types packages and TypeScript's libs, which is much " +
            "slower and can report errors in them.",
        }),
        bool("skipDefaultLibCheck", "Skip type checking .d.ts files that are included with TypeScript.", {
          warning: "skipLibCheck already skips every .d.ts file, so this has no effect unless that's turned off.",
        }),
      ],
    },
    {
      title: "Interop constraints",
      collapsed: true,
      fields: [
        bool("allowSyntheticDefaultImports", "Allow 'import x from y' when a module doesn't have a default export.", {
          default: true,
          warning: FALSE_REMOVED,
        }),
        bool("erasableSyntaxOnly", "Do not allow runtime constructs that are not part of ECMAScript.", {
          warning: "TypeScript syntax is already an error in JavaScript files, so this has no effect.",
        }),
        bool(
          "esModuleInterop",
          "Emit additional JavaScript to ease support for importing CommonJS modules. This enables 'allowSyntheticDefaultImports' for type compatibility.",
          { default: true, warning: FALSE_REMOVED },
        ),
        bool("forceConsistentCasingInFileNames", "Ensure that casing is correct in imports.", { default: true, warning: NO_MODULES }),
        bool("isolatedDeclarations", "Require sufficient annotation on exports so other tools can trivially generate declaration files.", {
          warning: NO_EMIT,
        }),
        bool("isolatedModules", "Ensure that each file can be safely transpiled without relying on other imports.", {
          warning: "Only matters when files are transpiled one by one; Apps Script runs them as written, so this has no effect.",
        }),
        bool("preserveSymlinks", "Disable resolving symlinks to their realpath. This correlates to the same flag in node.", { warning: NO_MODULES }),
        bool(
          "verbatimModuleSyntax",
          "Do not transform or elide any imports or exports not marked as type-only, ensuring they are written in the output file's format based on the 'module' setting.",
          { warning: NO_MODULES },
        ),
      ],
    },
    {
      title: "Modules",
      collapsed: true,
      fields: [
        oneOf(
          "module",
          ["commonjs", "es6", "es2015", "es2020", "es2022", "esnext", "node16", "node18", "node20", "nodenext", "preserve"],
          "Specify what module code is generated.",
          { defaultText: "unset", warning: NO_MODULES },
        ),
        oneOf("moduleResolution", ["node16", "nodenext", "bundler"], "Specify how TypeScript looks up a file from a given module specifier.", {
          defaultText: "nodenext if module is nodenext; node16 if module is node16 or node18; otherwise bundler",
          warning: NO_MODULES,
        }),
        bool("allowArbitraryExtensions", "Enable importing files with any extension, provided a declaration file is present.", { warning: NO_MODULES }),
        bool(
          "allowImportingTsExtensions",
          "Allow imports to include TypeScript file extensions. Requires '--moduleResolution bundler' and either '--noEmit' or '--emitDeclarationOnly' to be set.",
          { warning: NO_MODULES },
        ),
        bool("allowUmdGlobalAccess", "Allow accessing UMD globals from modules.", { warning: NO_MODULES }),
        str("baseUrl", "Specify the base directory to resolve non-relative module names.", { defaultText: "unset", warning: REMOVED }),
        list("customConditions", "Conditions to set in addition to the resolver-specific defaults when resolving imports.", {
          defaultText: "unset",
          warning: NO_MODULES,
        }),
        list("moduleSuffixes", "List of file name suffixes to search when resolving a module.", {
          defaultText: "unset",
          warning: "The suffixes also apply to the bundled @types, which then don't resolve, so the Apps Script globals go missing.",
        }),
        bool("noResolve", "Disallow 'import's, 'require's or '<reference>'s from expanding the number of files TypeScript should add to a project.", {
          warning: "This also stops the bundled @types from loading, so the Apps Script globals go missing.",
        }),
        bool("noUncheckedSideEffectImports", "Check side effect imports.", { default: true, warning: NO_MODULES }),
        json("paths", 'Specify a set of entries that re-map imports to additional lookup locations, as { "pattern": ["path", ...] }.', {
          defaultText: "unset",
          warning: NO_MODULES,
        }),
        bool("resolveJsonModule", "Enable importing .json files.", { warning: NO_MODULES }),
        bool("resolvePackageJsonExports", "Use the package.json 'exports' field when resolving package imports.", {
          defaultText: "true when moduleResolution is node16, nodenext, or bundler; otherwise false",
          warning: NO_MODULES,
        }),
        bool("resolvePackageJsonImports", "Use the package.json 'imports' field when resolving imports.", {
          defaultText: "true when moduleResolution is node16, nodenext, or bundler; otherwise false",
          warning: NO_MODULES,
        }),
        bool(
          "rewriteRelativeImportExtensions",
          "Rewrite '.ts', '.tsx', '.mts', and '.cts' file extensions in relative import paths to their JavaScript equivalent in output files.",
          { warning: NO_MODULES },
        ),
        str("rootDir", "Specify the root folder within your source files.", { defaultText: "computed from the list of input files", warning: NO_MODULES }),
        list("rootDirs", "Allow multiple folders to be treated as one when resolving modules.", {
          defaultText: "computed from the list of input files",
          warning: NO_MODULES,
        }),
        list("typeRoots", "Specify multiple folders that act like './node_modules/@types'.", {
          defaultText: "unset",
          warning: "The bundled @types are found through /node_modules/@types; changing this loses the Apps Script globals.",
        }),
      ],
    },
    {
      title: "Emit",
      collapsed: true,
      fields: [
        bool("noEmit", "Disable emitting files from a compilation.", {
          preset: true,
          warning: "Without it tsc tries to write .js output over the input .js files, which is an error (TS5055) on every check.",
        }),
        bool("declaration", "Generate .d.ts files from TypeScript and JavaScript files in your project.", {
          defaultText: "false, unless composite is set",
          warning: NO_EMIT,
        }),
        str("declarationDir", "Specify the output directory for generated declaration files.", { defaultText: "unset", warning: NO_EMIT }),
        bool("declarationMap", "Create sourcemaps for d.ts files.", { warning: NO_EMIT }),
        bool("downlevelIteration", "Emit more compliant, but verbose and less performant JavaScript for iteration.", { warning: REMOVED }),
        bool("emitBOM", "Emit a UTF-8 Byte Order Mark (BOM) in the beginning of output files.", { warning: NO_EMIT }),
        bool("emitDeclarationOnly", "Only output d.ts files and not JavaScript files.", { warning: NO_EMIT }),
        bool("importHelpers", "Allow importing helper functions from tslib once per project, instead of including them per-file.", { warning: NO_EMIT }),
        bool("inlineSourceMap", "Include sourcemap files inside the emitted JavaScript.", { warning: NO_EMIT }),
        bool("inlineSources", "Include source code in the sourcemaps inside the emitted JavaScript.", { warning: NO_EMIT }),
        str("mapRoot", "Specify the location where debugger should locate map files instead of generated locations.", { defaultText: "unset", warning: NO_EMIT }),
        oneOf("newLine", ["crlf", "lf"], "Set the newline character for emitting files.", { defaultText: "unset", warning: NO_EMIT }),
        bool("noEmitHelpers", "Disable generating custom helper functions like '__extends' in compiled output.", { warning: NO_EMIT }),
        bool("noEmitOnError", "Disable emitting files if any type checking errors are reported.", { warning: NO_EMIT }),
        str("outDir", "Specify an output folder for all emitted files.", { defaultText: "unset", warning: NO_EMIT }),
        str(
          "outFile",
          "Specify a file that bundles all outputs into one JavaScript file. If 'declaration' is true, also designates a file that bundles all .d.ts output.",
          { defaultText: "unset", warning: REMOVED },
        ),
        bool("preserveConstEnums", "Disable erasing 'const enum' declarations in generated code.", { warning: NO_EMIT }),
        bool("removeComments", "Disable emitting comments.", { warning: NO_EMIT }),
        bool("sourceMap", "Create source map files for emitted JavaScript files.", { warning: NO_EMIT }),
        str("sourceRoot", "Specify the root path for debuggers to find the reference source code.", { defaultText: "unset", warning: NO_EMIT }),
        bool("stripInternal", "Disable emitting declarations that have '@internal' in their JSDoc comments.", { warning: NO_EMIT }),
      ],
    },
    {
      title: "Projects",
      collapsed: true,
      fields: [
        bool("composite", "Enable constraints that allow a TypeScript project to be used with project references.", { warning: NO_PROJECTS }),
        bool("incremental", "Save .tsbuildinfo files to allow for incremental compilation of projects.", {
          defaultText: "false, unless composite is set",
          warning: NO_PROJECTS,
        }),
        str("tsBuildInfoFile", "Specify the path to .tsbuildinfo incremental compilation file.", { default: ".tsbuildinfo", warning: NO_PROJECTS }),
        bool("disableReferencedProjectLoad", "Reduce the number of projects loaded automatically by TypeScript.", { warning: EDITOR_ONLY }),
        bool("disableSolutionSearching", "Opt a project out of multi-project reference checking when editing.", { warning: EDITOR_ONLY }),
        bool(
          "disableSourceOfProjectReferenceRedirect",
          "Disable preferring source files instead of declaration files when referencing composite projects.",
          { warning: EDITOR_ONLY },
        ),
        bool(
          "assumeChangesOnlyAffectDirectDependencies",
          "Have recompiles in projects that use 'incremental' and 'watch' mode assume that changes within a file will only affect files directly depending on it.",
          { warning: NO_WATCH },
        ),
      ],
    },
    {
      title: "Compiler diagnostics",
      collapsed: true,
      fields: [
        bool("noCheck", "Disable full type checking (only critical parse and emit errors will be reported).", {
          warning: "Turns type checking off: only syntax errors are reported.",
        }),
        bool("diagnostics", "Output compiler performance information after building.", { warning: NO_OUTPUT }),
        bool("extendedDiagnostics", "Output more detailed compiler performance information after building.", { warning: NO_OUTPUT }),
        bool("explainFiles", "Print files read during the compilation including why it was included.", { warning: NO_OUTPUT }),
        bool("listEmittedFiles", "Print the names of emitted files after a compilation.", { warning: NO_OUTPUT }),
        bool("listFiles", "Print all of the files read during the compilation.", { warning: NO_OUTPUT }),
        bool("traceResolution", "Log paths used during the 'moduleResolution' process.", { warning: NO_OUTPUT }),
        str("generateCpuProfile", "Emit a v8 CPU profile of the compiler run for debugging.", { default: "profile.cpuprofile", warning: NO_FILES }),
        str("generateTrace", "Generates an event trace and a list of types.", { defaultText: "unset", warning: NO_FILES }),
      ],
    },
    {
      title: "Editor support",
      collapsed: true,
      fields: [
        bool("disableSizeLimit", "Remove the 20mb cap on total source code size for JavaScript files in the TypeScript language server.", {
          warning: EDITOR_ONLY,
        }),
        json("plugins", 'Specify a list of language service plugins to include, as [{ "name": "..." }].', { defaultText: "unset", warning: EDITOR_ONLY }),
      ],
    },
    {
      title: "Watch options",
      collapsed: true,
      fields: scoped("watch", [
        num("watchInterval", "The polling interval of watch mode, in milliseconds.", { defaultText: "unset", min: 0, warning: NO_WATCH }),
        oneOf(
          "watchFile",
          ["fixedpollinginterval", "prioritypollinginterval", "dynamicprioritypolling", "fixedchunksizepolling", "usefsevents", "usefseventsonparentdirectory"],
          "Specify how the TypeScript watch mode works.",
          { default: "usefsevents", warning: NO_WATCH },
        ),
        oneOf(
          "watchDirectory",
          ["usefsevents", "fixedpollinginterval", "dynamicprioritypolling", "fixedchunksizepolling"],
          "Specify how directories are watched on systems that lack recursive file-watching functionality.",
          { default: "usefsevents", warning: NO_WATCH },
        ),
        oneOf(
          "fallbackPolling",
          ["fixedinterval", "priorityinterval", "dynamicpriority", "fixedchunksize"],
          "Specify what approach the watcher should use if the system runs out of native file watchers.",
          { default: "priorityinterval", warning: NO_WATCH },
        ),
        bool(
          "synchronousWatchDirectory",
          "Synchronously call callbacks and update the state of directory watchers on platforms that don't support recursive watching natively.",
          { warning: NO_WATCH },
        ),
        list("excludeDirectories", "Remove a list of directories from the watch process.", { defaultText: "unset", warning: NO_WATCH }),
        list("excludeFiles", "Remove a list of files from the watch mode's processing.", { defaultText: "unset", warning: NO_WATCH }),
      ]),
    },
  ],
}

export type TypescriptConfig = {
  gs: Record<string, unknown>
  html: Record<string, unknown>
  watchOptions?: Record<string, unknown>
  fast: boolean
}

export const typescriptConfig = (values: Values): TypescriptConfig => {
  const fields = fieldsOf(typescript)
  const of = (scope?: Field["scope"]) => explicit(fields.filter(f => f.scope === scope), values)
  const shared = of()
  const watchOptions = of("watch")
  return {
    gs: { ...shared, ...of("gs") },
    html: { ...shared, ...of("html") },
    ...(Object.keys(watchOptions).length && { watchOptions }),
    fast: effective(fields.find(f => f.scope === "tsrs")!, values) === true,
  }
}
