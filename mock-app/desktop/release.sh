#!/bin/sh
# Builds build/Margin.dmg: a window with Margin, an arrow and the Applications
# folder, so installing is one drag. Needs a Mac.
#
# Optional, for an app Mac opens without a warning (needs a paid Apple
# Developer account):
#   MARGIN_SIGN_ID="Developer ID Application: Your Name (TEAMID)"
#   MARGIN_NOTARY_PROFILE=name   (saved once with: xcrun notarytool store-credentials name)
set -e
cd "$(dirname "$0")/.."
sh desktop/build.sh

vol=Margin
rw=build/Margin-rw.dmg
out=build/Margin.dmg
rm -f "$rw" "$out"
hdiutil detach "/Volumes/$vol" -quiet 2>/dev/null || true

# Retina background: one file that holds the 1x and 2x pictures.
tiffutil -cathidpicheck desktop/dmg/background.png desktop/dmg/background@2x.png -out build/background.tiff

hdiutil create -quiet -size 60m -fs HFS+ -volname "$vol" -ov "$rw"
hdiutil attach -quiet -readwrite -noverify -noautoopen "$rw"
cp -R build/Margin.app "/Volumes/$vol/"
ln -s /Applications "/Volumes/$vol/Applications"
mkdir "/Volumes/$vol/.background"
cp build/background.tiff "/Volumes/$vol/.background/background.tiff"
cp desktop/AppIcon.icns "/Volumes/$vol/.VolumeIcon.icns"
SetFile -a C "/Volumes/$vol" 2>/dev/null || true

# Lay out the window. Finder remembers this in the disk's .DS_Store.
osascript <<OSA
tell application "Finder"
  tell disk "$vol"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 860, 560}
    set opts to the icon view options of container window
    set arrangement of opts to not arranged
    set icon size of opts to 128
    set text size of opts to 13
    set background picture of opts to file ".background:background.tiff"
    set position of item "Margin.app" of container window to {170, 175}
    set position of item "Applications" of container window to {490, 175}
    update without registering applications
    delay 2
    close
  end tell
end tell
OSA

chmod -Rf go-w "/Volumes/$vol" || true
sync
hdiutil detach -quiet "/Volumes/$vol"
hdiutil convert -quiet "$rw" -format UDZO -imagekey zlib-level=9 -o "$out"
rm -f "$rw" build/background.tiff

if [ -n "$MARGIN_SIGN_ID" ]; then
  codesign --force --timestamp --sign "$MARGIN_SIGN_ID" "$out"
  if [ -n "$MARGIN_NOTARY_PROFILE" ]; then
    xcrun notarytool submit "$out" --keychain-profile "$MARGIN_NOTARY_PROFILE" --wait
    xcrun stapler staple "$out"
  fi
fi
echo "built $out"
