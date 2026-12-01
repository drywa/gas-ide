// Service worker: trigger (action click / Alt+Shift+K via _execute_action), offscreen lifecycle, and message relay.
import { errorText } from "./shared.ts";

let offscreen: Promise<void> | undefined;

const ensureOffscreen = () =>
  (offscreen ??= chrome.offscreen
    .hasDocument()
    .then((exists) =>
      exists
        ? undefined
        : chrome.offscreen.createDocument({
            url: "offscreen.html",
            reasons: [chrome.offscreen.Reason.WORKERS],
            justification:
              "Runs the tsrs type checker and formatters (wasm) in Web Workers.",
          }),
    )
    .catch((e) => {
      offscreen = undefined;
      throw e;
    }));

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    const answer = await chrome.tabs.sendMessage(tab.id, { type: "run" });
    console.log("[gaside] run started", answer);
  } catch (e) {
    console.warn(
      "[gaside] no frame with Monaco answered (not script.google.com, or reload the tab after installing)",
      e,
    );
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "background") return;
  ensureOffscreen()
    .then(() =>
      chrome.runtime.sendMessage({
        target: "offscreen",
        snapshot: message.snapshot,
      }),
    )
    .then(sendResponse, (e) => sendResponse({ error: errorText(e) }));
  return true;
});
