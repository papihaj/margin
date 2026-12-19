#!/bin/sh
set -e
cd "$(dirname "$0")/.."
sparkle="$(sh desktop/sparkle.sh)"
if [ $# -lt 2 ]; then
  echo "usage: sh desktop/appcast.sh <folder with the dmg> <download address ending in /> [private key file]" >&2
  exit 1
fi
if [ -n "$3" ]; then
  "$sparkle/bin/generate_appcast" --ed-key-file "$3" --download-url-prefix "$2" "$1"
else
  "$sparkle/bin/generate_appcast" --download-url-prefix "$2" "$1"
fi
