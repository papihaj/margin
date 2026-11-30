#!/bin/sh
set -e
cd "$(dirname "$0")/.."
if ! plutil -extract SUPublicEDKey raw desktop/Info.plist >/dev/null 2>&1; then
  echo "desktop/Info.plist has no SUPublicEDKey, so this release could never update itself" >&2
  exit 1
fi
sh desktop/build.sh
rm -rf build/dmg build/Margin.dmg
mkdir -p build/dmg
cp -R build/Margin.app build/dmg/
ln -s /Applications build/dmg/Applications
hdiutil create -quiet -volname Margin -srcfolder build/dmg -ov -format UDZO build/Margin.dmg
rm -rf build/dmg
echo "built build/Margin.dmg"
