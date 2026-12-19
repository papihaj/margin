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
mkdir build/dmg/.background
cp desktop/dmg-background.tiff build/dmg/.background/background.tiff

# Make a writable disk first, so Finder can save the window's look: the paper plane
# background (desktop/dmg-background.html draws it) and where the two icons sit.
rm -f build/Margin-rw.dmg
hdiutil create -quiet -volname Margin -srcfolder build/dmg -fs HFS+ -format UDRW -size "$(( $(du -sm build/dmg | cut -f1) + 20 ))m" build/Margin-rw.dmg
if [ -d /Volumes/Margin ]; then
  echo "Eject the disk called Margin first, then try again" >&2
  exit 1
fi
hdiutil attach -quiet -readwrite -noverify -noautoopen build/Margin-rw.dmg
osascript <<'SCRIPT'
tell application "Finder"
  tell disk "Margin"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 860, 548}
    set view to the icon view options of container window
    set arrangement of view to not arranged
    set icon size of view to 96
    set text size of view to 12
    set background picture of view to file ".background:background.tiff"
    set position of item "Margin.app" of container window to {165, 168}
    set position of item "Applications" of container window to {495, 168}
    close
    open
    delay 1
    close
  end tell
end tell
SCRIPT
sync
hdiutil detach -quiet /Volumes/Margin
hdiutil convert -quiet build/Margin-rw.dmg -format UDZO -ov -o build/Margin.dmg
rm -rf build/dmg build/Margin-rw.dmg
echo "built build/Margin.dmg"
