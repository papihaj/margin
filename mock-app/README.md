# Margin for developers

The [main page](../README.md) explains how to install and use Margin.

You need a Mac with an Apple chip, macOS 14 or later and the Xcode command line tools.

    ./start.sh                 # build the app and run it
    sh desktop/release.sh      # build build/Margin.dmg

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
`MARGIN_TEST_WEEK` sets how many milliseconds a note lasts. It works only when `MARGIN_TEST_DIR` is set.
`Margin --serve` runs only the service.

`extension/build-firefox.mjs` builds a Firefox version. It is untested and not part of the download.
