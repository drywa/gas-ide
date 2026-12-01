// MAIN world: the only context that can see the page's Monaco instance. Answers snapshot requests from the isolated
// content script synchronously, with JSON in the event detail (objects don't cross worlds reliably).
import { REQUEST_EVENT, SNAPSHOT_EVENT } from "./shared.ts"
import { buildSnapshot, type SidebarEntry } from "./snapshot.ts"

type Model = { uri: { path: string; toString(): string }; getLanguageId(): string; getValue(): string }
type Monaco = { editor: { getModels(): Model[]; getEditors?(): { getModel(): Model | null }[] } }

const isMonaco = (value: unknown): value is Monaco =>
  typeof (value as Monaco | undefined)?.editor?.getModels === "function"

const findMonaco = () => {
  const w = window as unknown as Record<string, unknown>
  if (isMonaco(w.monaco)) return w.monaco
  for (const key of Object.keys(w)) {
    try {
      if (isMonaco(w[key])) return w[key]
    } catch {}
  }
}

// `role=option` skips the inner menu button, which carries the same data-res-id. Class names are obfuscated, so
// only the ARIA and data attributes are relied on.
const readSidebar = () =>
  [...document.querySelectorAll<HTMLElement>('[role="option"][data-res-id]')].map(
    (el): SidebarEntry => ({
      id: el.dataset.resId ?? "",
      name: el.getAttribute("aria-label") ?? "",
      selected: el.getAttribute("aria-selected") === "true",
    }),
  )

const snapshot = (monaco: Monaco) =>
  buildSnapshot(
    monaco.editor.getModels().map(m => ({ uri: m.uri.toString(), path: m.uri.path, language: m.getLanguageId(), text: m.getValue() })),
    readSidebar(),
    monaco.editor.getEditors?.().map(e => e.getModel()).find(Boolean)?.uri.toString(),
  )

document.addEventListener(REQUEST_EVENT, () => {
  const monaco = findMonaco()
  document.dispatchEvent(new CustomEvent(SNAPSHOT_EVENT, { detail: JSON.stringify(monaco ? snapshot(monaco) : null) }))
})
