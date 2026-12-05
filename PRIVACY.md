# Privacy Policy

_Last updated: 2026-12-01_

gas-ide is an open-source Chrome extension that type-checks and formats Google Apps Script files in the editor at script.google.com.

## Data collection

gas-ide does not collect, store, transmit, sell or share any personal or user data.

## How your code is handled

- When it checks or formats your code (from its toolbar, popup or right-click menu commands, on a shortcut, on save, or as you type, depending on your settings), gas-ide reads the project files open in the Apps Script editor on script.google.com.
- Type checking and formatting run entirely on your device, in WebAssembly modules bundled with the extension.
- Your code is never uploaded to any server, and gas-ide makes no network requests of its own.
- Results are shown only in your browser: as markers and gas-ide's toolbar in the editor, in its popup and, if you turn on logging, in the page's developer console.

## Permissions

- **Access to `https://script.google.com/*`**: needed to read the open project files and show results in the editor. It is used for nothing else.
- **`offscreen`**: needed to run the bundled WebAssembly type checker and formatter in a background document.
- **`storage`**: keeps your gas-ide settings (synced with your browser profile, if you sync it) and whether its toolbar has been introduced. Nothing else is stored.

## Third parties, analytics, and remote code

gas-ide includes no analytics, tracking, advertising or third-party services, and it loads no remote code.

## Open source

The full source is available at https://github.com/<user>/<repo> under the MIT License, so you can verify these claims.

## Contact

<your verified contact email>
