#!/bin/sh
set -eu
mkdir -p _site
sh chat-lite/parsers/install.sh
cp index.html tools.js navigation.js navigation.css image-config.js image-auth.js image-auth.css image-downloader.js image-downloader.css _site/
cp chat-config.js chat-shared.js chat.js chat.css chat-authorize.html chat-authorize.js _site/
cp -R vendor _site/
cp admin-entry.js _site/
cp -R admin _site/
mkdir -p _site/chat-lite
cp chat-lite/index.html chat-lite/chat.css chat-lite/chat.js chat-lite/history.js chat-lite/plus.js chat-lite/documents.js _site/chat-lite/
