import { runFormatters } from "./format.ts"
import type { Envelope, GasFile } from "./shared.ts"

addEventListener("message", async ({ data: { id, payload } }: MessageEvent<Envelope<GasFile>>) => {
  postMessage({ id, payload: await runFormatters(payload.name, payload.text) })
})
