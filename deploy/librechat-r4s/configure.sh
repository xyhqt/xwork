#!/bin/sh
# Read a deployment value from the terminal without echoing it or using argv.
set -eu
cd "$(dirname "$0")"
umask 077

task_config_key=${1-OPENAI_API_KEY}
case "$task_config_key" in
    OPENAI_API_KEY|OPENAI_MODELS|OPENID_CLIENT_ID|OPENID_CLIENT_SECRET|LIBRECHAT_PUBLIC_URL|NGROK_AUTHTOKEN) task_config_optional=0 ;;
    IMAGE_GEN_OAI_API_KEY|IMAGE_GEN_OAI_MODEL|TAVILY_API_KEY|ANTHROPIC_API_KEY|GOOGLE_KEY) task_config_optional=1 ;;
    *) printf '%s\n' 'Usage: sh configure.sh KEY [--clear]; see .env.example for supported connection keys.' >&2; exit 1 ;;
esac
task_config_clear=0
case "${2-}" in
    '') ;;
    --clear) [ "$task_config_optional" = 1 ] || { printf '%s\n' 'Only optional tool/provider settings can be cleared.' >&2; exit 1; }; task_config_clear=1 ;;
    *) printf '%s\n' 'Unknown option.' >&2; exit 1 ;;
esac
[ -f .env ] && [ ! -L .env ] || { printf '%s\n' 'Run prepare.sh first; .env must be a regular file.' >&2; exit 1; }
for task_command in stty awk grep mktemp cmp; do
    command -v "$task_command" >/dev/null 2>&1 || {
        printf 'Missing command: %s (OpenWrt: apk add coreutils-stty)\n' "$task_command" >&2
        exit 1
    }
done

task_config_tmp=
task_config_original=
task_config_terminal=
cleanup() {
    [ -z "$task_config_terminal" ] || stty "$task_config_terminal" < /dev/tty 2>/dev/null || :
    [ -z "$task_config_tmp" ] || rm -f "$task_config_tmp"
    [ -z "$task_config_original" ] || rm -f "$task_config_original"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

task_config_value=
if [ "$task_config_clear" = 0 ]; then
    task_config_terminal=$(stty -g < /dev/tty)
    stty -echo < /dev/tty
    printf 'Paste %s (hidden), then press Enter: ' "$task_config_key" > /dev/tty
    IFS= read -r task_config_value < /dev/tty
    stty "$task_config_terminal" < /dev/tty
    printf '\n' > /dev/tty
fi

# These fields accept plain ASCII tokens/origins. Reject .env interpolation,
# quotes, whitespace and extra lines instead of trying to evaluate input.
if [ "$task_config_clear" = 0 ]; then
    printf '%s\n' "$task_config_value" | LC_ALL=C grep -Eq '^[A-Za-z0-9_./:@%+=?,&~-]+$' || {
        printf '%s\n' 'Unsupported characters or empty input; no values changed.' >&2
        exit 1
    }
fi
case "$task_config_key" in
    OPENAI_API_KEY|IMAGE_GEN_OAI_API_KEY)
        if [ "$task_config_clear" = 0 ]; then
            case "$task_config_value" in sk-?*) ;; *) printf '%s\n' 'Expected an OpenAI API key beginning with sk-.' >&2; exit 1 ;; esac
        fi ;;
    NGROK_AUTHTOKEN)
        printf '%s\n' "$task_config_value" | grep -Eq '^[A-Za-z0-9_-]{20,}$' || {
            printf '%s\n' 'Paste only the ngrok authtoken, without a command or quotes.' >&2; exit 1
        } ;;
    LIBRECHAT_PUBLIC_URL)
        printf '%s\n' "$task_config_value" | grep -Eq '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]+)?$' || {
            printf '%s\n' 'Expected an HTTPS origin without a path or trailing slash.' >&2; exit 1
        } ;;
esac

task_config_original=$(mktemp .env.original.XXXXXX)
cat .env > "$task_config_original"
task_config_tmp=$(mktemp .env.tmp.XXXXXX)
# Pass the value on stdin, never as an executable argument or shell expression.
printf '%s\n' "$task_config_value" | awk -v key="$task_config_key" -v optional="$task_config_optional" '
    BEGIN { if ((getline value < "/dev/stdin") != 1) exit 1 }
    index($0, key "=") == 1 { count++; print key "=" value; next }
    { print }
    END {
        if (count == 0 && optional == 1) print key "=" value
        else if (count != 1) exit 1
    }
' "$task_config_original" > "$task_config_tmp"
unset task_config_value
cmp -s .env "$task_config_original" || {
    printf '%s\n' '.env changed concurrently; retry without overwriting it.' >&2; exit 1
}
chmod 600 "$task_config_tmp"
mv "$task_config_tmp" .env
printf '%s saved (owner-only).\n' "$task_config_key"
