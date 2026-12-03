#!/bin/sh
# Start only the HTTPS entry for the configured LibreChat service.
set -eu
cd "$(dirname "$0")"
umask 077

read_setting() {
    awk -v key="$1" '
        index($0, key "=") == 1 { count++; value = substr($0, length(key) + 2) }
        END { if (count != 1 || value == "") exit 1; print value }
    ' .env
}
[ -f .env ] && [ ! -L .env ] || exit 1
[ -x ./bin/ngrok ] || { printf '%s\n' 'ngrok agent is not installed.' >&2; exit 1; }
task_tunnel_url=$(read_setting LIBRECHAT_PUBLIC_URL)
printf '%s\n' "$task_tunnel_url" | grep -Eq '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?\.ngrok-free\.(dev|app)$' || {
    printf '%s\n' 'Set the exact free ngrok HTTPS origin before starting.' >&2; exit 1
}
task_tunnel_token=$(read_setting NGROK_AUTHTOKEN)
printf '%s\n' "$task_tunnel_token" | grep -Eq '^[A-Za-z0-9_-]{20,}$' || exit 1
# The entry must not start with incomplete application credentials.
for task_tunnel_key in MONGO_URI OPENAI_API_KEY OPENAI_MODELS OPENID_CLIENT_ID OPENID_CLIENT_SECRET; do
    read_setting "$task_tunnel_key" >/dev/null || {
        printf 'Missing application setting: %s\n' "$task_tunnel_key" >&2; exit 1
    }
done

task_tunnel_tmp=$(mktemp .ngrok.tmp.XXXXXX)
trap 'rm -f "$task_tunnel_tmp"' EXIT HUP INT TERM
{
    printf 'version: "3"\nagent:\n  authtoken: %s\n' "$task_tunnel_token"
    printf '%s\n' '  web_addr: false' '  remote_management: false' '  update_check: false' '  console_ui: false' '  log: stdout' '  log_format: json' '  log_level: warn'
} > "$task_tunnel_tmp"
unset task_tunnel_token
chmod 600 "$task_tunnel_tmp"
mv "$task_tunnel_tmp" .ngrok.yml
./bin/ngrok config check --config .ngrok.yml >/dev/null
exec ./bin/ngrok http http://127.0.0.1:3080 --url "$task_tunnel_url" --inspect=false --config .ngrok.yml
