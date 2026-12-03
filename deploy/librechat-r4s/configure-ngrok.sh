#!/bin/sh
# A short command for hidden entry of the ngrok agent token.
set -eu
cd "$(dirname "$0")"
exec sh ./configure.sh NGROK_AUTHTOKEN
