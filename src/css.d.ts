/** Stylesheets are bundled as text (build.ts), for the editor toolbar's shadow root. */
declare module "*.css" {
  const css: string
  export default css
}
