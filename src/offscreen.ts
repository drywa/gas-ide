// Offscreen document: owns the workers (service workers can't create them) and answers check and format requests.
import type { CheckRequest, CheckResult, Configs, Envelope, FormatRequest, FormatResult, Job, Outcome } from "./shared.ts"

const spawn = <In, Out>(url: string, onCrash: (error: string) => Out) => {
  const worker = new Worker(url, { type: "module" })
  const pending = new Map<number, (result: Out) => void>()
  let next = 0
  worker.addEventListener("message", ({ data }: MessageEvent<Envelope<Out>>) => {
    pending.get(data.id)?.(data.payload)
    pending.delete(data.id)
  })
  worker.addEventListener("error", e => {
    pending.forEach(resolve => resolve(onCrash(`${url}: ${e.message || "worker error"}`)))
    pending.clear()
  })
  return (payload: In) =>
    new Promise<Out>(resolve => {
      pending.set(++next, resolve)
      worker.postMessage({ id: next, payload } satisfies Envelope<In>)
    })
}

const check = spawn<CheckRequest, Outcome<CheckResult>>("check.worker.js", error => ({ ok: false, error }))
const format = spawn<FormatRequest, Outcome<FormatResult>>("format.worker.js", error => ({ ok: false, error }))

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") return
  const { job, configs }: { job: Job; configs: Configs } = message
  const answer: Promise<unknown> =
    job.type === "check" ? check({ files: job.files, config: configs.typescript }) : format({ file: job.file, config: configs.oxfmt })
  answer.then(sendResponse)
  return true
})
