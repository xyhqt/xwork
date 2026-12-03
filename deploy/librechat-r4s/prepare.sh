#!/bin/sh
# Creates local secrets without touching the router, its disks or an existing .env.
set -eu
cd "$(dirname "$0")"
umask 077
if [ -e .env ]; then
    printf '%s\n' '.env already exists; no values were changed.'
    exit 0
fi
for task_command in tr dd sed mktemp ln; do
    command -v "$task_command" >/dev/null 2>&1 || {
        printf 'Required command is missing: %s\n' "$task_command" >&2
        exit 1
    }
done
[ -r /dev/urandom ] || { printf '%s\n' '/dev/urandom is unavailable.' >&2; exit 1; }
random_hex() {
    task_random_length=$(($1 * 2))
    # Minimal OpenWrt builds may omit od, hexdump and openssl. Filtering the
    # kernel random stream gives uniformly distributed hexadecimal digits.
    task_random_value=$(LC_ALL=C tr -dc '0-9a-f' < /dev/urandom |
        dd bs=1 count="$task_random_length" 2>/dev/null)
    [ "${#task_random_value}" -eq "$task_random_length" ] || {
        printf '%s\n' 'Random secret generation failed; no .env was created.' >&2
        return 1
    }
    case "$task_random_value" in *[!0-9a-f]*) return 1 ;; esac
    printf '%s' "$task_random_value"
}
# Assign separately so a failed command substitution aborts before sed can
# produce a configuration containing empty secrets.
task_jwt_secret=$(random_hex 32)
task_jwt_refresh_secret=$(random_hex 32)
task_creds_key=$(random_hex 32)
task_creds_iv=$(random_hex 16)
task_openid_session_secret=$(random_hex 32)
task_env_tmp=$(mktemp .env.tmp.XXXXXX)
trap 'rm -f "$task_env_tmp"' EXIT HUP INT TERM
sed \
    -e "s/^JWT_SECRET=$/JWT_SECRET=$task_jwt_secret/" \
    -e "s/^JWT_REFRESH_SECRET=$/JWT_REFRESH_SECRET=$task_jwt_refresh_secret/" \
    -e "s/^CREDS_KEY=$/CREDS_KEY=$task_creds_key/" \
    -e "s/^CREDS_IV=$/CREDS_IV=$task_creds_iv/" \
    -e "s/^OPENID_SESSION_SECRET=$/OPENID_SESSION_SECRET=$task_openid_session_secret/" \
    .env.example > "$task_env_tmp"
# An atomic hard link also refuses to replace a file created concurrently.
ln "$task_env_tmp" .env
printf '%s\n' 'Created .env (owner-only). Fill the blank connection settings before starting.'
