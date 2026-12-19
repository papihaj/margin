#!/bin/sh
set -e
cd "$(dirname "$0")/.."
app="build/Margin.app/Contents"
sparkle="$(sh desktop/sparkle.sh)"
rm -rf build/Margin.app
mkdir -p "$app/MacOS" "$app/Frameworks" "$app/Resources/web" "$app/Resources/extension/icons"
ditto "$sparkle/Sparkle.framework" "$app/Frameworks/Sparkle.framework"
cp "$sparkle/LICENSE" "$app/Resources/Sparkle-LICENSE.txt"
cp desktop/Info.plist "$app/Info.plist"
cp desktop/AppIcon.icns "$app/Resources/AppIcon.icns"
cp ui/* "$app/Resources/web/"
cp extension/*.js extension/manifest.json "$app/Resources/extension/"
cp extension/icons/*.png "$app/Resources/extension/icons/"
swiftc -swift-version 5 -O -target arm64-apple-macos14.0 -F "$sparkle" -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks desktop/*.swift -o "$app/MacOS/Margin"
codesign --force --sign - build/Margin.app
echo "built build/Margin.app"
