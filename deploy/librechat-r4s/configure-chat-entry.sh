#!/bin/sh
# Run from a staged copy, keeping the currently mounted entry files intact until validation.
set -eu
task_entry_source=$(CDPATH= cd "$(dirname "$0")" && pwd)
cd "${1:-/root/xwork-chat}"
umask 077
for task_entry_file in chat-entry.cjs prepare-chat-entry.cjs compose.entry.yaml .chat-entry-settings.json; do
    [ -f "$task_entry_source/$task_entry_file" ] && [ ! -L "$task_entry_source/$task_entry_file" ] || exit 1
done
if [ "$task_entry_source" = "$PWD" ]; then
    printf '%s\n' 'Stage new entry files in a separate directory before applying them.' >&2; exit 1
fi
run_compose() {
    if [ -f .ai-admin-enabled ] && [ -f compose.ai.yaml ]; then set -- -f compose.ai.yaml "$@"; fi
    if [ -f compose.sidebar.yaml ] && [ -f .librechat-sidebar-index.html ]; then set -- -f compose.sidebar.yaml "$@"; fi
    if [ -f compose.mobile.yaml ] && [ -f .librechat-mobile-index.html ]; then set -- -f compose.mobile.yaml "$@"; fi
    if [ -f compose.entry.yaml ]; then set -- -f compose.entry.yaml "$@"; fi
    if [ -f compose.admin-images.yaml ]; then set -- -f compose.admin-images.yaml "$@"; fi
    if [ -f compose.r2.yaml ]; then set -- -f compose.r2.yaml "$@"; fi
    docker compose --project-directory "$PWD" -f compose.yaml "$@"
}
run_compose config --quiet
task_entry_backup=$(mktemp -d .chat-entry-backup.XXXXXX)
task_entry_files='compose.entry.yaml .librechat-entry-server.js chat-entry.cjs .chat-entry-settings.json'
for task_entry_file in $task_entry_files; do
    if [ -e "$task_entry_file" ]; then
        [ -f "$task_entry_file" ] && [ ! -L "$task_entry_file" ] || exit 1
        cp -p "$task_entry_file" "$task_entry_backup/$task_entry_file"
    fi
done
for task_entry_file in .env compose.yaml compose.r2.yaml compose.admin-images.yaml; do
    if [ -f "$task_entry_file" ]; then cp -p "$task_entry_file" "$task_entry_backup/$task_entry_file"; fi
done
task_entry_applied=0
task_entry_complete=0
restore_entry() {
    task_entry_status=$?
    if [ "$task_entry_applied" = 1 ] && [ "$task_entry_complete" = 0 ]; then
        for task_entry_file in $task_entry_files; do
            if [ -f "$task_entry_backup/$task_entry_file" ]; then
                cp -p "$task_entry_backup/$task_entry_file" "$task_entry_file"
            else rm -f "$task_entry_file"; fi
        done
        run_compose up -d --no-deps --force-recreate librechat || :
        printf 'Entry update rolled back. Backup: %s\n' "$task_entry_backup" >&2
    fi
    exit "$task_entry_status"
}
trap restore_entry EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

run_compose exec -T librechat node --check < "$task_entry_source/chat-entry.cjs"
run_compose exec -T librechat node < "$task_entry_source/prepare-chat-entry.cjs" > "$task_entry_backup/server.new"
run_compose exec -T librechat node --check < "$task_entry_backup/server.new"
run_compose exec -T librechat node -e '
    const fs=require("fs"),s=JSON.parse(fs.readFileSync(0,"utf8"));
    const origin=new URL(s.origin),auth=new URL(s.supabaseURL);
    if(origin.protocol!=="https:"||origin.origin!==s.origin||auth.protocol!=="https:"||
        auth.origin+"/auth/v1"!==process.env.OPENID_ISSUER?.replace(/\/$/,"")||
        typeof s.publishableKey!=="string"||!s.publishableKey.startsWith("sb_publishable_"))
      throw Error("Entry settings must match the existing first-party login provider");
    const api=require("@librechat/api");
    if(process.env.OPENID_REUSE_TOKENS!=="false")throw Error("Entry requires the existing native refresh-token mode");
    for(const key of ["isTokenRetired","isTwoFactorEnrollmentRequired","clearSessionHintCookie"])
      if(typeof api[key]!=="function")throw Error("Installed authentication helpers are incompatible");
    if(typeof require("express-rate-limit").rateLimit!=="function")throw Error("Rate limiter is unavailable");
' < "$task_entry_source/.chat-entry-settings.json"
for task_entry_file in .env compose.yaml compose.r2.yaml compose.admin-images.yaml $task_entry_files; do
    if [ -f "$task_entry_backup/$task_entry_file" ]; then
        cmp -s "$task_entry_file" "$task_entry_backup/$task_entry_file" || {
            printf '%s\n' 'Deployment changed concurrently; no entry files were installed.' >&2; exit 1;
        }
    fi
done
task_entry_applied=1
cp "$task_entry_backup/server.new" .librechat-entry-server.js
for task_entry_file in chat-entry.cjs compose.entry.yaml .chat-entry-settings.json; do
    cp "$task_entry_source/$task_entry_file" "$task_entry_file"
done
chmod 644 .librechat-entry-server.js chat-entry.cjs compose.entry.yaml .chat-entry-settings.json
run_compose config --quiet
run_compose up -d --no-deps --force-recreate librechat
run_compose exec -T librechat node -e '
    (async()=>{for(let n=0;n<60;n++){
        try{const r=await fetch("http://127.0.0.1:3080/xwork/entry/continue?state="+"a".repeat(32),
            {redirect:"manual",signal:AbortSignal.timeout(3000)});
            if(r.status===303&&r.headers.get("location")==="/oauth/openid")return;
        }catch{}await new Promise(r=>setTimeout(r,2000));
    }throw Error("Entry route did not recover");})().catch(e=>{console.error(e.message);process.exitCode=1});
'
task_entry_complete=1
printf 'Account-bound chat entry configured. Backup: %s\n' "$task_entry_backup"
