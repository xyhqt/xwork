#!/bin/sh
# Back up only installed configuration; database and image data need separate backups.
set -eu
cd "$(dirname "$0")"
umask 077
[ -f .env ] && [ ! -L .env ] && [ -f compose.yaml ] && [ ! -L compose.yaml ] || {
    printf '%s\n' 'Expected a configured deployment with regular .env and compose.yaml files.' >&2; exit 1
}
[ ! -L .backups ] || { printf '%s\n' 'Backup directory must not be a symlink.' >&2; exit 1; }
mkdir -p .backups
chmod 700 .backups
task_backup_directory=$(mktemp -d .backups/config.XXXXXX)
task_backup_complete=0
cleanup() {
    if [ "$task_backup_complete" = 0 ]; then rm -rf "$task_backup_directory"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM
# Inspect each layer separately. A later mount may shadow a file still needed
# when the operator rolls back that layer. Keep expanded config out of logs.
command -v jq >/dev/null || { echo 'Configuration backup requires jq.' >&2; exit 1; }
manifest="$task_backup_directory/manifest"
printf '%s\n' .env > "$manifest"
for layer in compose.yaml compose.r2.yaml compose.admin-images.yaml compose.entry.yaml compose.mobile.yaml compose.sidebar.yaml compose.ai.yaml; do
    if [ "$layer" = compose.ai.yaml ] && [ -f .ai-admin-enabled ] && [ ! -f "$layer" ]; then
        echo 'Missing enabled configuration: compose.ai.yaml' >&2; exit 1
    fi
    if [ ! -e "$layer" ] && [ ! -L "$layer" ]; then continue; fi
    [ -f "$layer" ] && [ ! -L "$layer" ] || { echo "Invalid configuration: $layer" >&2; exit 1; }
    printf '%s\n' "$layer" >> "$manifest"
    if [ "$layer" = compose.ai.yaml ] && [ ! -f .ai-admin-enabled ]; then continue; fi
    docker compose -p xwork-backup -f "$layer" config --no-consistency --no-env-resolution --format json \
        > "$task_backup_directory/model" 2>/dev/null || { echo "Cannot read configuration: $layer" >&2; exit 1; }
    jq -r '.services[] | ((.volumes[]? | select(.type == "bind") | .source),
        (.env_file[]? | select(.required != false) | .path)) |
        if type == "string" and (explode | all(. >= 32 and . != 127)) then . else error("Invalid mount path") end' \
        "$task_backup_directory/model" >> "$manifest"
    jq -r '.services[].env_file[]? | select(.required == false) | .path |
        if (explode | all(. >= 32 and . != 127)) then . else error("Invalid env path") end' \
        "$task_backup_directory/model" > "$task_backup_directory/optional"
    while IFS= read -r file; do
        if [ -e "$file" ] || [ -L "$file" ]; then printf '%s\n' "$file" >> "$manifest"; fi
    done < "$task_backup_directory/optional"
done
rm -f "$task_backup_directory/model" "$task_backup_directory/optional"
# Preserve previously backed-up installed artifacts even when an overlay is disabled.
for file in .ai-admin-enabled .r2.env librechat.yaml ai-policy.cjs xwork-admin-ai.cjs .librechat-ai-*.js \
    .librechat-mobile-index.html mobile-viewport.js mobile-viewport.css mobile-composer.js \
    .librechat-r2.yaml .librechat-r2-files.js .librechat-r2-messages.js .librechat-entry-server.js \
    .chat-entry-settings.json .librechat-sidebar-index.html chat-entry.cjs r2-refresh.cjs; do
    if [ -e "$file" ] || [ -L "$file" ]; then printf '%s\n' "$file" >> "$manifest"; fi
done
set --
missing=0
root=$(pwd -P)
while IFS= read -r file; do
    file=${file#"$root"/}
    file=${file#./}
    case "$file" in ''|/*|-*|../*|*/../*|*/..) echo "Unsupported backup path: $file" >&2; exit 1;; esac
    parent=${file%/*}
    while [ "$parent" != "$file" ] && [ "$parent" != "." ]; do
        [ ! -L "$parent" ] || { echo "Refusing symlink: $parent" >&2; exit 1; }
        case "$parent" in */*) parent=${parent%/*};; *) break;; esac
    done
    case "$file" in
        .pwa-client.*)
            if [ -d "$file" ] && [ ! -L "$file" ] && [ -f "$file/index.html" ] && [ -f "$file/sw.js" ]; then
                set -- "$@" "$file"; continue
            fi;;
    esac
    if [ ! -f "$file" ] || [ -L "$file" ]; then
        echo "Missing or non-regular backup file: $file" >&2; missing=1; continue
    fi
    set -- "$@" "$file"
done < "$manifest"
[ "$missing" = 0 ] || exit 1
printf '%s\n' "$@" | LC_ALL=C sort -u > "$manifest"
set --
while IFS= read -r file; do set -- "$@" "$file"; done < "$manifest"
tar -czf "$task_backup_directory/config.tar.gz" "$@"
rm -f "$manifest"
chmod 600 "$task_backup_directory/config.tar.gz"
tar -tzf "$task_backup_directory/config.tar.gz" >/dev/null
task_backup_complete=1
printf 'Configuration backup verified: %s/config.tar.gz\n' "$task_backup_directory"
