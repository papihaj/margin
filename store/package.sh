#!/bin/sh
set -e
cd "$(dirname "$0")/../app/extension"
mkdir -p ../build
rm -f ../build/margin-extension.zip
zip -q -X ../build/margin-extension.zip manifest.json *.js icons/*.png
echo "built app/build/margin-extension.zip"
