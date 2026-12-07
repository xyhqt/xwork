#!/bin/sh
# Apply from a separate staging directory; preserve all active overlays.
set -eu
task_sidebar_source=$(CDPATH= cd "$(dirname "$0")" && pwd)
cd "${1:-/root/xwork-chat}"
umask 077
[ "$task_sidebar_source" != "$PWD" ] || { printf '%s\n' 'Stage sidebar files separately before applying.' >&2; exit 1; }
for task_sidebar_file in sidebar-layout.js prepare-sidebar.cjs compose.sidebar.yaml; do
    [ -f "$task_sidebar_source/$task_sidebar_file" ] && [ ! -L "$task_sidebar_source/$task_sidebar_file" ] || exit 1
done
run_compose() {
    if [ -f .ai-admin-enabled ] && [ -f compose.ai.yaml ]; then set -- -f compose.ai.yaml "$@"; fi
    if [ -f compose.sidebar.yaml ]; then set -- -f compose.sidebar.yaml "$@"; fi
    if [ -f compose.mobile.yaml ] && [ -f .librechat-mobile-index.html ]; then set -- -f compose.mobile.yaml "$@"; fi
    if [ -f compose.entry.yaml ]; then set -- -f compose.entry.yaml "$@"; fi
    if [ -f compose.admin-images.yaml ]; then set -- -f compose.admin-images.yaml "$@"; fi
    if [ -f compose.r2.yaml ]; then set -- -f compose.r2.yaml "$@"; fi
    docker compose --project-directory "$PWD" -f compose.yaml "$@"
}
run_compose config --quiet
task_sidebar_backup=$(mktemp -d .sidebar-layout-backup.XXXXXX)
task_sidebar_owned='compose.sidebar.yaml .librechat-sidebar-index.html'
task_sidebar_originals='.env compose.yaml compose.r2.yaml compose.admin-images.yaml compose.entry.yaml compose.mobile.yaml'
for task_sidebar_file in $task_sidebar_owned $task_sidebar_originals; do
    if [ -e "$task_sidebar_file" ]; then
        [ -f "$task_sidebar_file" ] && [ ! -L "$task_sidebar_file" ] || exit 1
        cp -p "$task_sidebar_file" "$task_sidebar_backup/$task_sidebar_file"
    fi
done
task_sidebar_applied=0
task_sidebar_complete=0
restore_sidebar() {
    task_sidebar_status=$?
    if [ "$task_sidebar_applied" = 1 ] && [ "$task_sidebar_complete" = 0 ]; then
        for task_sidebar_file in $task_sidebar_owned; do
            if [ -f "$task_sidebar_backup/$task_sidebar_file" ]; then cp -p "$task_sidebar_backup/$task_sidebar_file" "$task_sidebar_file";
            else rm -f "$task_sidebar_file"; fi
        done
        run_compose up -d --no-deps --force-recreate librechat || :
        printf 'Sidebar update rolled back. Backup: %s\n' "$task_sidebar_backup" >&2
    fi
    exit "$task_sidebar_status"
}
trap restore_sidebar EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM
run_compose exec -T librechat node --check < "$task_sidebar_source/sidebar-layout.js"
task_sidebar_revision=$(sha256sum "$task_sidebar_source/sidebar-layout.js" | cut -d ' ' -f 1)
task_sidebar_preparer=$(cat "$task_sidebar_source/prepare-sidebar.cjs")
run_compose exec -T librechat node -e "$task_sidebar_preparer" "$task_sidebar_revision" \
    < "$task_sidebar_source/sidebar-layout.js" > "$task_sidebar_backup/index.new"
for task_sidebar_file in $task_sidebar_owned $task_sidebar_originals; do
    if [ -f "$task_sidebar_backup/$task_sidebar_file" ]; then
        cmp -s "$task_sidebar_file" "$task_sidebar_backup/$task_sidebar_file" || {
            printf '%s\n' 'Deployment changed concurrently; no sidebar files were installed.' >&2; exit 1;
        }
    elif [ -e "$task_sidebar_file" ]; then
        printf '%s\n' 'An overlay appeared concurrently; no sidebar files were installed.' >&2; exit 1
    fi
done
task_sidebar_applied=1
cp "$task_sidebar_backup/index.new" .librechat-sidebar-index.html
cp "$task_sidebar_source/compose.sidebar.yaml" compose.sidebar.yaml
chmod 644 .librechat-sidebar-index.html compose.sidebar.yaml
run_compose config --quiet
run_compose up -d --no-deps --force-recreate librechat
run_compose exec -T librechat node -e '
    (async()=>{for(let n=0;n<60;n++){
        try{const r=await fetch("http://127.0.0.1:3080/c/new",{signal:AbortSignal.timeout(3000)});
            if(r.ok&&(await r.text()).includes(`data-xwork-sidebar-layout="${process.argv[1]}"`))return;
        }catch{}await new Promise(r=>setTimeout(r,2000));
    }throw Error("Sidebar HTML did not recover");})().catch(e=>{console.error(e.message);process.exitCode=1});
' "$task_sidebar_revision"
task_sidebar_complete=1
printf 'Native sidebar strip enabled by default. Backup: %s\n' "$task_sidebar_backup"
