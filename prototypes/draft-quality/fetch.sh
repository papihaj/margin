#!/bin/sh
# Downloads the source pages into pages/ (ignored by git) and extracts their text.
set -e
cd "$(dirname "$0")"
mkdir -p pages
fetch() { curl -sSfL --max-time 30 -A 'Mozilla/5.0 (compatible; generic-fetch)' -o "pages/$1.html" "$2"; }
fetch tools https://www.anthropic.com/engineering/writing-tools-for-agents
fetch agents https://www.anthropic.com/engineering/building-effective-agents
fetch spacing https://en.wikipedia.org/wiki/Spacing_effect
fetch caching https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching
fetch workers https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
python3 -I extract.py pages/*.html
