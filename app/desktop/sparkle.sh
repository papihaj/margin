#!/bin/sh
set -e
cd "$(dirname "$0")/.."
version=2.10.1
sum=1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27
into=".sparkle/$version"
if [ ! -d "$into" ]; then
  rm -rf "$into.part"
  mkdir -p "$into.part"
  curl -fsSL -o "$into.part/Sparkle.tar.xz" "https://github.com/sparkle-project/Sparkle/releases/download/$version/Sparkle-$version.tar.xz"
  echo "$sum  $into.part/Sparkle.tar.xz" | shasum -a 256 -c - >/dev/null
  tar -xJf "$into.part/Sparkle.tar.xz" -C "$into.part"
  rm "$into.part/Sparkle.tar.xz"
  mv "$into.part" "$into"
fi
echo "$PWD/$into"
