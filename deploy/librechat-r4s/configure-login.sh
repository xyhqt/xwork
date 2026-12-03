#!/bin/sh
# Enter both OIDC client values on the router without exposing them in argv.
set -eu
cd "$(dirname "$0")"
sh ./configure.sh OPENID_CLIENT_ID
sh ./configure.sh OPENID_CLIENT_SECRET
