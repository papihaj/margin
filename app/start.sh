#!/bin/sh
set -e
cd "$(dirname "$0")"
sh desktop/build.sh
exec ./build/Margin.app/Contents/MacOS/Margin
