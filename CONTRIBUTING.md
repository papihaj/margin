# Contributing to Margin

Thank you for helping. Ideas and bug reports are welcome on the
[Issues page](https://github.com/papihaj/margin/issues).

## Build and test

You need a Mac with an Apple chip, macOS 14 or later, the Xcode command line
tools and Node.js 20 or later.

    cd mock-app
    ./start.sh                              # build the app and run it
    node --test test/service.test.mjs       # no windows
    npm install --no-save playwright@1.58.2
    npx playwright install chromium
    node --test test/browser.test.mjs       # hidden browser
    node --test test/app.test.mjs           # windows appear on screen

Quit your own copy of Margin before you run `./start.sh`, because both use the
same port and notes. The [developer notes](mock-app/README.md) say what is in
each folder.

## Send a change

New work goes into the `develop` branch. The `main` branch holds what has been
released.

1. Fork the repository and make a branch from `develop`.
2. Make one focused change, with a test for what a person would notice.
3. Open a pull request into `develop` that says what changed and why. GitHub
   suggests `main` at first, so change it.

Tests run on every pull request. They may wait for approval before they start.
A pull request needs approval before it can be merged.

## Keep it safe

Margin reads text from any web page, so treat that text as untrusted.

- Show page text with `textContent`. Don't use `innerHTML`,
  `insertAdjacentHTML`, `eval` or `new Function`.
- Only make links from `http` and `https` addresses.
- Keep the local service on `127.0.0.1`, with its host, origin and header
  checks.
- Don't add remote code, tracking or new network requests.
- Don't add new dependencies or browser permissions without opening an issue
  first.
- Never commit passwords, keys or your own notes.

## Report a security problem

Please don't open a public issue. Open the repository's **Security** tab and
choose **Report a vulnerability**, which only the maintainer can see.

## License

Your contributions are shared under the [MIT license](LICENSE).
