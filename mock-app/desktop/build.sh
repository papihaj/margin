#!/bin/sh
set -e
cd "$(dirname "$0")/.."
app="build/Margin.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources"
cp desktop/Info.plist "$app/Info.plist"
cp desktop/AppIcon.icns "$app/Resources/AppIcon.icns"
swiftc -swift-version 5 -O desktop/*.swift -o "$app/MacOS/Margin"
codesign --force --sign - build/Margin.app >/dev/null 2>&1
echo "built build/Margin.app"
