#!/bin/sh
set -e
cd "$(dirname "$0")/../mock-app/extension"
mkdir -p ../build
rm -f ../build/margin-extension.zip
zip -q -X ../build/margin-extension.zip manifest.json *.js icons/*.png
echo "built mock-app/build/margin-extension.zip"
