#!/bin/sh
set -e
cd "$(dirname "$0")/.."
sh desktop/build.sh
rm -rf build/dmg build/Margin.dmg
mkdir -p build/dmg
cp -R build/Margin.app build/dmg/
ln -s /Applications build/dmg/Applications
hdiutil create -quiet -volname Margin -srcfolder build/dmg -ov -format UDZO build/Margin.dmg
rm -rf build/dmg
echo "built build/Margin.dmg"
