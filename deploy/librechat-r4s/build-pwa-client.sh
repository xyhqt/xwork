#!/bin/sh
# Run on the build machine, with an output directory for the R4S installer.
set -eu
patch_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
mkdir -p "${1:?Specify an output directory}"
out=$(CDPATH= cd "$1" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
src=$work/LibreChat
rev=d4e85d2205c78413ee27d631d7e3b7313556f21d
git init -q "$src"
git -C "$src" fetch -q --depth=1 https://github.com/danny-avila/LibreChat.git "$rev"
git -C "$src" checkout -q --detach FETCH_HEAD
git -C "$src" apply "$patch_dir/pwa-client.patch"
cd "$src"
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PUPPETEER_SKIP_DOWNLOAD=true npm ci --ignore-scripts --no-audit --no-fund
npm run build:data-provider
npm run build:client-package
npm run build:chat
npm run build:client
# The server injects mobile and sidebar customizations into index.html.
rm -f client/dist/index.html.gz client/dist/index.html.br
COPYFILE_DISABLE=1 tar -czf "$work/pwa-client.tar.gz" -C client/dist .
cp "$work/pwa-client.tar.gz" "$patch_dir/chatgpt-share.cjs" "$patch_dir/maintain-pwa-releases.cjs" "$out/"
(cd "$out" && shasum -a 256 pwa-client.tar.gz > pwa-client.sha256)
