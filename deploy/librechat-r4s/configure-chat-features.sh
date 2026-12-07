#!/bin/sh
# Apply the optional chat tools on the R4S, using its installed schema and parser.
set -eu
task_feature_source_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
[ -f "$task_feature_source_dir/chat-features.cjs" ] && [ -f "$task_feature_source_dir/provision-unified-chat.cjs" ] || {
    printf '%s\n' 'Keep chat-features.cjs and provision-unified-chat.cjs beside this script.' >&2; exit 1
}
task_feature_source=$(cat "$task_feature_source_dir/chat-features.cjs")
task_feature_provisioner=$(cat "$task_feature_source_dir/provision-unified-chat.cjs")
cd "${1:-/root/xwork-chat}"
umask 077
task_feature_files='.env compose.yaml librechat.yaml'
task_feature_configs=librechat.yaml
for task_feature_file in $task_feature_files; do
    [ -f "$task_feature_file" ] && [ ! -L "$task_feature_file" ] || {
        printf 'Expected a regular file: %s\n' "$task_feature_file" >&2; exit 1
    }
done
task_feature_r2=0
task_feature_admin=0
if [ -f .librechat-r2.yaml ]; then
    [ -f compose.r2.yaml ] && [ ! -L .librechat-r2.yaml ] || exit 1
    task_feature_r2=1
    task_feature_configs="$task_feature_configs .librechat-r2.yaml"
    task_feature_files="$task_feature_files .librechat-r2.yaml"
elif [ -f .r2.env ]; then
    printf '%s\n' 'R2 credentials exist without a derived configuration; review the deployment first.' >&2
    exit 1
fi
if [ -f compose.admin-images.yaml ]; then task_feature_admin=1; fi
run_compose() {
    if [ -f .ai-admin-enabled ] && [ -f compose.ai.yaml ]; then set -- -f compose.ai.yaml "$@"; fi
    if [ -f compose.sidebar.yaml ] && [ -f .librechat-sidebar-index.html ]; then set -- -f compose.sidebar.yaml "$@"; fi
    if [ -f compose.mobile.yaml ] && [ -f .librechat-mobile-index.html ]; then set -- -f compose.mobile.yaml "$@"; fi
    if [ -f compose.entry.yaml ]; then set -- -f compose.entry.yaml "$@"; fi
    if [ "$task_feature_admin" = 1 ]; then set -- -f compose.admin-images.yaml "$@"; fi
    if [ "$task_feature_r2" = 1 ]; then set -- -f compose.r2.yaml "$@"; fi
    docker compose --project-directory "$PWD" --env-file "${task_feature_env:-.env}" \
        -f "${task_feature_compose:-compose.yaml}" "$@"
}
run_compose config --quiet
task_feature_backup=$(mktemp -d .chat-features-backup.XXXXXX)
for task_feature_file in $task_feature_files; do
    cp -p "$task_feature_file" "$task_feature_backup/$task_feature_file"
done
task_feature_applied=0
task_feature_complete=0
restore_features() {
    task_feature_status=$?
    unset task_feature_env task_feature_compose
    if [ "$task_feature_applied" = 1 ] && [ "$task_feature_complete" = 0 ]; then
        for task_feature_file in $task_feature_files; do
            cp -p "$task_feature_backup/$task_feature_file" "$task_feature_file"
        done
        run_compose up -d --no-deps --force-recreate librechat || :
        printf 'Chat update failed; original settings restored from %s.\n' "$task_feature_backup" >&2
    fi
    exit "$task_feature_status"
}
trap restore_features EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM
task_feature_bytes=$(wc -c < "$task_feature_backup/.env" | tr -d '[:space:]')
render_features() {
    task_feature_mode=$1
    task_feature_input=$2
    { printf '%s\n' "$task_feature_bytes"; cat "$task_feature_backup/.env" "$task_feature_input"; } |
        run_compose exec -T librechat node -e "$task_feature_source" "xwork-features-$task_feature_mode"
}

# Preflight all candidates before changing any live file.
for task_feature_file in $task_feature_configs; do
    render_features config "$task_feature_backup/$task_feature_file" > "$task_feature_backup/$task_feature_file.new"
    chmod 644 "$task_feature_backup/$task_feature_file.new"
done
render_features compose "$task_feature_backup/compose.yaml" > "$task_feature_backup/compose.yaml.new"
render_features plan "$task_feature_backup/librechat.yaml" > "$task_feature_backup/plan.json"
task_feature_endpoints=$(render_features endpoints "$task_feature_backup/librechat.yaml")
awk -v endpoints="$task_feature_endpoints" '
    /^XWORK_CHAT_ENDPOINTS=/ { if (!seenEndpoints++) print "XWORK_CHAT_ENDPOINTS=" endpoints; next }
    /^XWORK_CHAT_FEATURES=/ { if (!seenFeatures++) print "XWORK_CHAT_FEATURES=enabled"; next }
    { print }
    END {
        if (!seenEndpoints) print "XWORK_CHAT_ENDPOINTS=" endpoints
        if (!seenFeatures) print "XWORK_CHAT_FEATURES=enabled"
    }
' "$task_feature_backup/.env" > "$task_feature_backup/.env.new"
chmod 600 "$task_feature_backup/.env.new" "$task_feature_backup/compose.yaml.new"
task_feature_env="$task_feature_backup/.env.new"
task_feature_compose="$task_feature_backup/compose.yaml.new"
run_compose config --quiet
unset task_feature_env task_feature_compose
verify_original_files() {
    for task_feature_file in $task_feature_files; do
        cmp -s "$task_feature_file" "$task_feature_backup/$task_feature_file" || {
            printf '%s\n' 'Deployment changed concurrently; no files were replaced.' >&2; exit 1
        }
    done
}
verify_original_files
# Use the native Agent model and role ACLs. These helpers only create/reuse
# reserved assistants; private agents and all user conversations stay separate.
run_compose exec -T -e "XWORK_CHAT_OWNER_ID=${XWORK_CHAT_OWNER_ID:-}" librechat node -e "$task_feature_source
$task_feature_provisioner" xwork-features-provision > "$task_feature_backup/assistants.json"
verify_original_files
task_feature_applied=1
for task_feature_file in $task_feature_files; do
    mv "$task_feature_backup/$task_feature_file.new" "$task_feature_file"
done
run_compose up -d --no-deps --force-recreate librechat
run_compose exec -T librechat node -e '
    (async () => {
        for (let attempt = 0; attempt < 60; attempt++) {
            try {
                const response = await fetch("http://127.0.0.1:3080/health", { signal: AbortSignal.timeout(3000) });
                if (response.ok) return;
            } catch {}
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        throw new Error("LibreChat health check did not recover.");
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
'
task_feature_complete=1
printf 'Chat features configured. Backup: %s\n' "$task_feature_backup"
cat "$task_feature_backup/plan.json"
printf '\n%s\n' 'Image generation still depends on the OpenAI project permissions and credits.'
