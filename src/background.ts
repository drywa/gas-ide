// Service worker: the run/format commands, offscreen lifecycle, message relay, and what content scripts can't do
// themselves (read the shortcuts, open extension and chrome:// pages). The action's click opens the popup.
import { loadSettings } from "./settings.ts";
import { oxfmtConfig } from "./settings-oxfmt.ts";
import { typescriptConfig } from "./settings-typescript.ts";
import { errorText, type Configs, type Query } from "./shared.ts";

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

const configs = async (): Promise<Configs> => {
  const settings = await loadSettings();
  return {
    oxfmt: oxfmtConfig(settings.oxfmt),
    typescript: typescriptConfig(settings.typescript),
  };
};

// `run` type-checks the project and marks the problems in the editor; `format` formats the active file.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab?.id || (command !== "run" && command !== "format")) return;
  try {
    const answer = await chrome.tabs.sendMessage(tab.id, { type: command });
    console.log(`[gas-ide] ${command} started`, answer);
  } catch (e) {
    console.warn(
      "[gas-ide] no frame with Monaco answered (not script.google.com, or reload the tab after installing)",
      e,
    );
  }
});

const answer = (query: Query): Promise<unknown> => {
  switch (query) {
    case "commands":
      return chrome.commands.getAll();
    case "settings":
      return chrome.runtime.openOptionsPage();
    case "shortcuts":
      return chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  }
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "background") return;
  if (message.query) {
    answer(message.query).then(sendResponse, (e) =>
      sendResponse({ ok: false, error: errorText(e) }),
    );
    return true;
  }
  Promise.all([ensureOffscreen(), configs()])
    .then(([, configs]) =>
      chrome.runtime.sendMessage({
        target: "offscreen",
        job: message.job,
        configs,
      }),
    )
    .then(sendResponse, (e) =>
      sendResponse({ ok: false, error: errorText(e) }),
    );
  return true;
});
