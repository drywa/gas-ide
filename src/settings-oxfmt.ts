// oxfmt's options (dprint-plugin-oxc 0.52.1 schema). Docs are the schema's, plus what each means for Apps Script files.
import { bool, explicit, fieldsOf, json, list, num, oneOf, type Field, type Section, type Values } from "./settings.ts"

const onlyFor = (what: string) =>
  `Apps Script projects only have .gs, .html and appsscript.json files, so this only affects ${what} and does nothing here.`
const NO_JSX = "Apps Script doesn't support JSX, so this has no effect."
const NO_TAILWIND = "Oxc only implements Tailwind CSS class sorting in JS, which the wasm build gas-ide runs can't use, so this has no effect."

/** A sub-option of `parent`'s object form (`"jsdoc": { "capitalizeDescriptions": false }`). */
const sub = (parent: string, fields: Field[]) => fields.map(f => ({ ...f, id: `${parent}.${f.key}`, parent }))

export const oxfmt: Section = {
  id: "oxfmt",
  title: "oxfmt",
  doc:
    "The formatter (oxc_formatter, built to wasm as dprint-plugin-oxc). .gs files are formatted as JavaScript, pages as " +
    "HTML (with their <script> and <style>), and appsscript.json as JSON. Scriptlets (<? ?>) are kept verbatim.",
  preview: values => oxfmtConfig(values),
  groups: [
    {
      title: "General",
      fields: [
        num(
          "lineWidth",
          "How many characters can be written on a single line. Oxc supports 1 to 320, and other values use the default. " +
            "gas-ide uses 80 (Prettier's width) unless set; oxfmt's own default is 100.",
          { default: 100, preset: 80, min: 1, max: 320 },
        ),
        num("indentWidth", "The number of characters for an indent. Oxc supports 0 to 24, and other values use the default.", {
          default: 2,
          min: 0,
          max: 24,
        }),
        oneOf("indentStyle", ["space", "tab"], "Whether to use tabs or spaces.", { default: "space" }),
        oneOf("lineEnding", ["lf", "crlf", "cr"], "The kind of line ending.", {
          default: "lf",
          warning: "The Apps Script editor keeps LF line endings and converts what gas-ide writes back to them, so this has no effect.",
        }),
        bool("insertFinalNewline", "Whether to end files with a newline.", { default: true }),
      ],
    },
    {
      title: "Semicolons, commas and quotes",
      fields: [
        oneOf(
          "semicolons",
          ["always", "asNeeded"],
          "Whether to use semicolons. always: semicolons are always added at the end of each statement. asNeeded: " +
            "semicolons are added only in places where it's needed, to protect from ASI.",
          { default: "always" },
        ),
        oneOf(
          "trailingCommas",
          ["all", "es5", "none"],
          "Print trailing commas wherever possible in multi-line comma-separated syntactic structures. es5: only where " +
            "ES5 supports them. Outside of JS/TS, all and es5 are the same.",
          { default: "all" },
        ),
        oneOf("quoteStyle", ["double", "single"], "The type of quote used when representing string literals. Applies to JS/TS and CSS.", {
          default: "double",
        }),
        oneOf("jsxQuoteStyle", ["double", "single"], "The type of quote used in JSX attributes.", { default: "double", warning: NO_JSX }),
        oneOf(
          "quoteProperties",
          ["asNeeded", "preserve", "consistent"],
          "Whether property names inside objects should be quoted. asNeeded: quotes when necessary. preserve: maintains " +
            "quotes on properties. consistent: all properties are quoted if any property requires quoting.",
          { default: "asNeeded" },
        ),
        oneOf("arrowParentheses", ["always", "asNeeded"], "Whether to add non-necessary parentheses to arrow functions.", {
          default: "always",
        }),
      ],
    },
    {
      title: "Line breaks and spaces",
      fields: [
        oneOf(
          "expand",
          ["auto", "never"],
          "Whether to expand object and array literals to multiple lines. auto: objects are expanded when the first " +
            "property has a leading newline, arrays are always collapsed unless they contain a newline. never: objects " +
            "and arrays are never expanded, if they are shorter than the line width.",
          { default: "auto" },
        ),
        oneOf(
          "operatorPosition",
          ["end", "start"],
          "Controls the position of operators in binary expressions when they wrap lines: at the end of the current " +
            "line, or at the start of the next one.",
          { default: "end" },
        ),
        bool(
          "experimentalTernaries",
          "[EXPERIMENTAL - NOT FULLY SUPPORTED] Try Prettier's new ternary formatting before it becomes the default behavior.",
        ),
        bool("bracketSpacing", "Surround the inner contents of some braces with spaces. Applies to JS/TS and JSON.", { default: true }),
        oneOf("proseWrap", ["preserve", "always", "never"], "How to wrap prose in YAML and Markdown.", {
          default: "preserve",
          warning: onlyFor("YAML and Markdown"),
        }),
      ],
    },
    {
      title: "HTML",
      fields: [
        bool("bracketSameLine", "Place the last angle bracket in HTML, Vue, and JSX tags on the same line as the last attribute."),
        oneOf(
          "attributePosition",
          ["auto", "multiline"],
          "How HTML, Vue, and JSX/TSX attributes are positioned: automatically, or each on its own line.",
          { default: "auto" },
        ),
        oneOf(
          "htmlWhitespaceSensitivity",
          ["css", "strict", "ignore"],
          "Whitespace sensitivity in HTML. css: whitespace around an element is significant when the element is inline " +
            "by default in CSS (ex. <span>), so it's not added or removed there. strict: whitespace around every element " +
            "is significant. ignore: whitespace around every element is insignificant, so it's added or removed freely. " +
            "Takes precedence over htmlWhitespaceSensitivityIgnore.",
          { default: "css" },
        ),
        bool(
          "htmlWhitespaceSensitivityIgnore",
          "Whether HTML templates always use hard line breaks for wrapping. Used when htmlWhitespaceSensitivity is unset.",
        ),
        bool("vueIndentScriptAndStyle", "Whether to indent script and style blocks in Vue files.", { warning: onlyFor("Vue files") }),
      ],
    },
    {
      title: "Embedded code and comments",
      fields: [
        oneOf(
          "embeddedLanguageFormatting",
          ["auto", "off"],
          "Whether to format code embedded in a file (ex. CSS or GraphQL in a JS template literal, or code blocks in " +
            "JSDoc comments). auto: when its language is identified.",
          { default: "auto" },
        ),
        bool(
          "jsdoc",
          "Enable JSDoc comment formatting. The options below refine it. gas-ide turns it on, since JSDoc is where " +
            "the types of .gs files live (oxfmt's own default is off).",
          { preset: true },
        ),
        ...sub("jsdoc", [
          bool("capitalizeDescriptions", "Capitalize the first letter of tag descriptions.", { default: true }),
          oneOf(
            "commentLineStrategy",
            ["singleLine", "multiline", "keep"],
            "How to format JSDoc comment blocks: convert to a single line when possible, always use multiple lines, or " +
              "preserve the original line layout.",
            { default: "singleLine" },
          ),
          bool("separateTagGroups", "Add blank lines between different tag groups."),
          bool("separateReturnsFromParam", "Add a blank line between the last @param and @returns."),
          bool("bracketSpacing", "Add spaces inside JSDoc type braces."),
          bool("descriptionWithDot", "Add a trailing dot to descriptions."),
          bool(
            "addDefaultToDescription",
            "Append default values to @param descriptions. gas-ide turns it off: [x=1] already states the default, so " +
              "the description would only repeat it.",
            { default: true, preset: false },
          ),
          bool("preferCodeFences", "Use fenced code blocks for code without a language tag."),
          oneOf(
            "lineWrappingStyle",
            ["greedy", "balance"],
            "How JSDoc description lines wrap at the configured line width: always re-wrap text to fit, or keep original " +
              "line breaks when they fit.",
            { default: "greedy" },
          ),
          bool("descriptionTag", "Emit a @description tag instead of an inline description."),
          bool("keepUnparsableExampleIndent", "Preserve indentation in unparsable @example code."),
        ]),
      ],
    },
    {
      title: "Sorting",
      fields: [
        bool(
          "sortImports",
          "Sort import statements. .gs files can't import, so this only affects <script type=\"module\"> in pages. The " +
            "options below refine it.",
        ),
        ...sub("sortImports", [
          bool("partitionByNewline", "Partition imports by newlines."),
          bool("partitionByComment", "Partition imports by comments."),
          bool("sortSideEffects", "Sort side effects imports."),
          oneOf(
            "order",
            ["asc", "desc"],
            "Sort import sources in ascending or descending order. Group order and the order of entries within each " +
              "group stay as configured.",
            { default: "asc" },
          ),
          bool("ignoreCase", "Ignore case when sorting.", { default: true }),
          bool(
            "newlinesBetween",
            "Whether to insert blank lines between different import groups. Defaults to false when partitionByNewline " +
              "is true because the two cannot be used together.",
            { default: true },
          ),
          json(
            "newlineBoundaryOverrides",
            "Whether to insert blank lines at each boundary between import groups, as an array of true, false or null. " +
              "A null value uses newlinesBetween.",
            { default: [] },
          ),
          list("internalPattern", "Patterns to identify internal imports.", { default: ["~/", "@/", "#"] }),
          json(
            "groups",
            "The groups to sort the imports into. Each item is a group name, an array of group names that are sorted " +
              'together, or a { "newlinesBetween": boolean } marker that overrides whether there is a blank line ' +
              "between the groups before and after it. Within an array of group names, the order of names breaks ties " +
              "between imports from the same source.",
            { default: ["builtin", "external", ["internal", "subpath"], ["parent", "sibling", "index"], "style", "unknown"] },
          ),
          json(
            "customGroups",
            "Definitions for custom import groups referenced by groups: an array of { groupName, elementNamePattern?, " +
              "selector?, modifiers? }. elementNamePattern is glob patterns that match import sources; selector is one " +
              "of type, side_effect_style, side_effect, style, index, sibling, parent, subpath, internal, builtin, " +
              "external, import; modifiers must all be present, from side_effect, type, value, default, wildcard, named.",
            { default: [] },
          ),
        ]),
        bool("sortPackageJson", "Whether to sort the properties of package.json files.", {
          default: true,
          warning: onlyFor("package.json"),
        }),
        ...sub("sortPackageJson", [
          bool("sortScripts", "Whether to sort the scripts alphabetically.", { warning: onlyFor("package.json") }),
        ]),
        bool("sortTailwindcss", "Sort Tailwind CSS classes.", { warning: NO_TAILWIND }),
        ...sub("sortTailwindcss", [
          list("functions", "Custom functions to sort classes in.", { default: [], warning: NO_TAILWIND }),
          list("attributes", "Custom attributes to sort classes in.", { default: [], warning: NO_TAILWIND }),
          bool("preserveWhitespace", "Preserve whitespace in class strings.", { warning: NO_TAILWIND }),
        ]),
      ],
    },
    {
      title: "Languages",
      doc: "Turning a language off leaves its files as they are.",
      fields: [
        bool("javascript.enabled", "Whether to format JavaScript and JSX files (.gs files).", { default: true }),
        bool("html.enabled", "Whether to format HTML and XHTML files (pages).", { default: true }),
        bool("json.enabled", "Whether to format JSON files (appsscript.json).", { default: true }),
        bool("css.enabled", "Whether to format CSS files.", { default: true }),
        bool("graphql.enabled", "Whether to format GraphQL files.", { default: true }),
        ...(
          [
            ["typescript", "TypeScript and TSX files"],
            ["jsonc", "JSONC files"],
            ["json5", "JSON5 files"],
            ["scss", "SCSS files"],
            ["less", "Less files"],
            ["yaml", "YAML files"],
            ["markdown", "Markdown files"],
            ["vue", "Vue files"],
            ["toml", "TOML files"],
          ] as const
        ).map(([lang, files]) => bool(`${lang}.enabled`, `Whether to format ${files}.`, { default: true, warning: onlyFor(files) })),
      ],
    },
  ],
}

/** The plugin config: what gas-ide or the user set; a sub-option set while its parent is on turns it into the object form. */
export const oxfmtConfig = (values: Values): Record<string, unknown> => {
  const fields = fieldsOf(oxfmt)
  return Object.fromEntries(
    fields
      .filter(f => !f.parent)
      .flatMap(f => {
        const subs = explicit(fields.filter(s => s.parent === f.id), values)
        const value = values[f.id] ?? f.preset
        if (Object.keys(subs).length && (value ?? f.default)) return [[f.key, subs]]
        return value === undefined ? [] : [[f.key, value]]
      }),
  )
}
