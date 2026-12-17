#!/bin/sh
set -eu
cd "$(dirname "$0")"
npm ci --omit=optional --ignore-scripts --no-fund --no-audit
mkdir -p ../../vendor/chat
for name in markdown-it fflate pdfjs-dist heic-to; do cp "node_modules/$name/LICENSE" "../../vendor/chat/$name-LICENSE"; done
cp node_modules/markdown-it/dist/markdown-it.min.js node_modules/fflate/umd/index.js node_modules/pdfjs-dist/legacy/build/pdf.min.mjs node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs node_modules/heic-to/dist/csp/heic-to.min.js ../../vendor/chat/
for dir in standard_fonts cmaps; do mkdir -p "../../vendor/chat/$dir"; cp -R "node_modules/pdfjs-dist/$dir/." "../../vendor/chat/$dir/"; done
