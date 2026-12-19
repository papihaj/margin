#!/bin/sh
set -e
cd "$(dirname "$0")/.."
electron=45.5.0
packager=20.3.1
builder=26.18.0
stage=build/windows-app
rm -rf "$stage"
mkdir -p "$stage/web" "$stage/extension/icons"
cp windows/main.js windows/preload.js windows/library.js windows/server.js windows/placement.js windows/update.js windows/flight.html "$stage/"
cp ui/* "$stage/web/"
cp extension/*.js extension/manifest.json "$stage/extension/"
cp extension/icons/*.png "$stage/extension/icons/"
node -e '
const fs = require("node:fs");
const { version } = require("./extension/manifest.json");
const found = /<key>SUPublicEDKey<\/key>\s*<string>([^<]+)<\/string>/.exec(fs.readFileSync("desktop/Info.plist", "utf8"));
const updateKey = process.env.MARGIN_UPDATE_KEY || found?.[1] || "";
console.log(JSON.stringify({ name: "margin", productName: "Margin", version, main: "main.js", license: "MIT", description: "Sticky notes from the pages you read", author: "papihaj", updateKey }));
' > "$stage/package.json"
if [ "$1" = "--stage" ]; then exit 0; fi
rm -rf build/windows build/windows-installer build/Margin-Setup.exe build/Margin-Windows.zip
sips -s format png -z 256 256 desktop/AppIcon.icns --out build/icon-256.png >/dev/null
node windows/icon.js build/margin.ico build/icon-256.png
npx --yes "@electron/packager@$packager" "$stage" Margin --platform=win32 --arch=x64 --electron-version="$electron" --out=build/windows --overwrite --icon=build/margin.ico --no-asar
mv build/windows/Margin-win32-x64 build/windows/Margin
node -e '
const path = require("node:path");
console.log(JSON.stringify({
  appId: "local.margin.app",
  productName: "Margin",
  electronVersion: process.argv[1],
  directories: { output: path.resolve("build/windows-installer") },
  win: { icon: path.resolve("build/margin.ico") },
  nsis: { oneClick: true, perMachine: false, artifactName: "Margin-Setup.exe" },
  publish: null,
}));
' "$electron" > build/installer.json
npx --yes "electron-builder@$builder" --win nsis --x64 --prepackaged "$PWD/build/windows/Margin" --projectDir "$stage" --config "$PWD/build/installer.json" --publish never
cp build/windows-installer/Margin-Setup.exe build/Margin-Setup.exe
if node -e 'process.exit(require("./build/windows-app/package.json").updateKey ? 0 : 1)'; then
  echo "built build/Margin-Setup.exe, which checks for updates"
else
  echo "built build/Margin-Setup.exe without updates, because desktop/Info.plist has no SUPublicEDKey yet"
fi
