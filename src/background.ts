// Service worker: the settings page (action click), the run/format commands, offscreen lifecycle, and message relay.
import { loadSettings } from "./settings.ts";
import { oxfmtConfig } from "./settings-oxfmt.ts";
import { typescriptConfig } from "./settings-typescript.ts";
import { errorText, type Configs } from "./shared.ts";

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

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "background") return;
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
