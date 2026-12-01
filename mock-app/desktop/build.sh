#!/bin/sh
set -e
cd "$(dirname "$0")/.."
app="build/Margin.app/Contents"
rm -rf build/Margin.app
mkdir -p "$app/MacOS" "$app/Resources/web" "$app/Resources/extension/icons"
cp desktop/Info.plist "$app/Info.plist"
cp desktop/AppIcon.icns "$app/Resources/AppIcon.icns"
cp ui/* "$app/Resources/web/"
cp extension/*.js extension/manifest.json "$app/Resources/extension/"
cp extension/icons/*.png "$app/Resources/extension/icons/"
swiftc -swift-version 5 -O -target arm64-apple-macos14.0 desktop/*.swift -o "$app/MacOS/Margin"
if [ -n "$MARGIN_SIGN_ID" ]; then
  codesign --force --options runtime --timestamp --sign "$MARGIN_SIGN_ID" build/Margin.app
else
  codesign --force --sign - build/Margin.app
fi
echo "built build/Margin.app"
