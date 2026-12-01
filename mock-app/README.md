# Margin for developers

The [main page](../README.md) explains how to install and use Margin.

You need a Mac with an Apple chip, macOS 14 or later and the Xcode command line tools.

    ./start.sh                 # build the app and run it
    sh desktop/release.sh      # build build/Margin.dmg

`release.sh` makes the install window (the picture is `desktop/dmg/background.svg`;
export it again to `background.png` and `background@2x.png` after editing).
It runs Finder, so it needs a logged-in Mac.

Without an Apple Developer ID, Mac asks people to click **Open Anyway** the first
time, and the install window says how. To skip that, set `MARGIN_SIGN_ID` to your
Developer ID Application certificate and `MARGIN_NOTARY_PROFILE` to a saved
`notarytool` profile before running `release.sh`. It then signs, notarizes and
staples the app and the disk image.

| Folder | What is in it |
|---|---|
| `desktop` | The Mac app, including the local service the extension saves to |
| `extension` | The browser extension and the note designs |
| `ui` | The pages the app shows |
| `test` | Tests |

The app listens on `127.0.0.1:4777`. Notes are kept in `~/Library/Application Support/Margin/notes.json`.
It copies the extension to `~/Margin Extension` when it starts.

## Tests

Build first. The tests need Node.js 20 or later.

    node --test test/service.test.mjs   # the service, without any windows
    node --test test/app.test.mjs       # the Mac app. Windows appear on screen for a few seconds.
    node --test test/browser.test.mjs   # the extension and the Margin window, in Chromium

The browser tests need Playwright. Set `PLAYWRIGHT` to its folder if `import "playwright"` does not resolve.

These variables point a test copy somewhere else: `MARGIN_PORT`, `MARGIN_DATA`, `MARGIN_EXTENSION_DIR`, `MARGIN_SETTINGS`.
`Margin --serve` runs only the service.

`extension/build-firefox.mjs` builds a Firefox version. It is untested and not part of the download.
