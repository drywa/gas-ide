// Offscreen document: owns the workers (service workers can't create them) and answers analyze requests.
import { formatTarget, isScript } from "./snapshot.ts"
import type { CheckResult, Envelope, FormatResult, GasFile, Outcome, Report, Snapshot } from "./shared.ts"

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

const check = spawn<GasFile[], Outcome<CheckResult>>("check.worker.js", error => ({ ok: false, error }))
const format = spawn<GasFile, Outcome<FormatResult>[]>("format.worker.js", error => [{ ok: false, error }])

const analyze = async (snapshot: Snapshot): Promise<Report> => {
  const target = formatTarget(snapshot)
  const [checked, formatted] = await Promise.all([
    check(snapshot.files.filter(isScript)),
    target.file ? format(target.file) : target,
  ])
  return { check: checked, format: formatted }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") return
  analyze(message.snapshot).then(sendResponse)
  return true
})
