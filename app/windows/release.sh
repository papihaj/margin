#!/bin/sh
set -e
cd "$(dirname "$0")/.."
if ! plutil -extract SUPublicEDKey raw desktop/Info.plist >/dev/null 2>&1; then
  echo "desktop/Info.plist has no SUPublicEDKey, so this release could never update itself" >&2
  exit 1
fi
if [ ! -f desktop/sparkle.sh ]; then
  echo "desktop/sparkle.sh is missing. Merge the sparkle branch first, which provides the signing tool" >&2
  exit 1
fi
unset MARGIN_UPDATE_KEY
sh windows/build.sh
sparkle="$(sh desktop/sparkle.sh)"
node windows/sign.js "$sparkle/bin/sign_update" "$@"
