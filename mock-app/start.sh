#!/bin/sh
# Starts the note service and the Mac notes. Ctrl+C stops both.
#   ./start.sh --reset    back up your notes and start with none
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js is needed. Install it from nodejs.org."; exit 1; }
for arg in "$@"; do
  case "$arg" in
    --reset) [ -f data/notes.json ] && cp data/notes.json "data/notes.backup.$(date +%s).json" && echo "{\"version\":1,\"notes\":[]}" > data/notes.json && echo "Old notes copied to data/ as a backup." ;;
    *) echo "Unknown option $arg"; exit 1 ;;
  esac
done
sh desktop/build.sh
node extension/build-firefox.mjs
node server/server.mjs &
server=$!
app=""
cleanup() { kill $app $server 2>/dev/null || true; }
trap cleanup EXIT
trap 'exit 0' INT TERM
sleep 0.7
kill -0 $server 2>/dev/null || exit 1
./build/Margin.app/Contents/MacOS/Margin &
app=$!
echo "Try it on http://127.0.0.1:${LEARN_PORT:-4777}/demo  (load the extension and click its button, see README.md)"
echo "Press Ctrl+C to stop."
wait $app
