// The one DOM helper the options page, the popup and the editor toolbar share.
export type Child = Node | string | false | undefined | null | 0

/** An element with `props` assigned (handlers included) and the truthy `children` appended; "" is kept. */
export const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag)
  Object.assign(el, props)
  el.append(...children.filter(c => c || c === "").map(c => c as Node | string))
  return el
}
