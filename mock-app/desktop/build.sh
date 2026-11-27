#!/bin/sh
# Builds build/Learn.app from main.swift. Needs the Xcode command line tools.
set -e
cd "$(dirname "$0")/.."
app="build/Learn.app/Contents"
mkdir -p "$app/MacOS"
cp desktop/Info.plist "$app/Info.plist"
swiftc -swift-version 5 -O desktop/*.swift -o "$app/MacOS/Learn"
codesign --force --sign - build/Learn.app >/dev/null 2>&1
echo "built build/Learn.app"
