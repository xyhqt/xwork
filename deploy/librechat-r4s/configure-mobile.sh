#!/bin/sh
# Apply from a separate staging directory, preserving all active overlays.
set -eu
task_mobile_source=$(CDPATH= cd "$(dirname "$0")" && pwd)
cd "${1:-/root/xwork-chat}"
umask 077
[ "$task_mobile_source" != "$PWD" ] || { printf '%s\n' 'Stage mobile files separately before applying.' >&2; exit 1; }
for task_mobile_file in mobile-viewport.js mobile-viewport.css mobile-composer.js prepare-mobile.cjs compose.mobile.yaml; do
    [ -f "$task_mobile_source/$task_mobile_file" ] && [ ! -L "$task_mobile_source/$task_mobile_file" ] || exit 1
done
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
task_mobile_backup=$(mktemp -d .mobile-backup.XXXXXX)
task_mobile_owned='compose.mobile.yaml .librechat-mobile-index.html mobile-viewport.js mobile-viewport.css mobile-composer.js'
# Both overlays may mount the HTML. Update the active sidebar copy too, so
# the keyboard fix and the native sidebar preference survive either order.
if [ -f compose.sidebar.yaml ] && [ -f .librechat-sidebar-index.html ]; then
    task_mobile_owned="$task_mobile_owned .librechat-sidebar-index.html"
fi
task_mobile_originals='.env compose.yaml compose.r2.yaml compose.admin-images.yaml compose.entry.yaml compose.sidebar.yaml compose.ai.yaml .ai-admin-enabled'
for task_mobile_file in $task_mobile_owned $task_mobile_originals; do
    if [ -e "$task_mobile_file" ]; then
        [ -f "$task_mobile_file" ] && [ ! -L "$task_mobile_file" ] || exit 1
        cp -p "$task_mobile_file" "$task_mobile_backup/$task_mobile_file"
    fi
done
task_mobile_applied=0
task_mobile_complete=0
restore_mobile() {
    task_mobile_status=$?
    if [ "$task_mobile_applied" = 1 ] && [ "$task_mobile_complete" = 0 ]; then
        for task_mobile_file in $task_mobile_owned; do
            if [ -f "$task_mobile_backup/$task_mobile_file" ]; then cp -p "$task_mobile_backup/$task_mobile_file" "$task_mobile_file";
            else rm -f "$task_mobile_file"; fi
        done
        run_compose up -d --no-deps --force-recreate librechat || :
        printf 'Mobile update rolled back. Backup: %s\n' "$task_mobile_backup" >&2
    fi
    exit "$task_mobile_status"
}
trap restore_mobile EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM
for task_mobile_file in mobile-viewport.js mobile-composer.js prepare-mobile.cjs; do
    run_compose exec -T librechat node --check < "$task_mobile_source/$task_mobile_file"
done
task_mobile_revision=$(cat "$task_mobile_source/mobile-viewport.js" "$task_mobile_source/mobile-viewport.css" "$task_mobile_source/mobile-composer.js" | sha256sum | cut -d ' ' -f 1)
run_compose exec -T librechat node - "$task_mobile_revision" < "$task_mobile_source/prepare-mobile.cjs" > "$task_mobile_backup/index.new"
for task_mobile_file in $task_mobile_owned $task_mobile_originals; do
    if [ -f "$task_mobile_backup/$task_mobile_file" ]; then
        cmp -s "$task_mobile_file" "$task_mobile_backup/$task_mobile_file" || {
            printf '%s\n' 'Deployment changed concurrently; no mobile files were installed.' >&2; exit 1;
        }
    elif [ -e "$task_mobile_file" ]; then
        printf '%s\n' 'An overlay appeared concurrently; no mobile files were installed.' >&2; exit 1
    fi
done
task_mobile_applied=1
for task_mobile_file in mobile-viewport.js mobile-viewport.css mobile-composer.js compose.mobile.yaml; do
    cp "$task_mobile_source/$task_mobile_file" "$task_mobile_file"
    chmod 644 "$task_mobile_file"
done
cp "$task_mobile_backup/index.new" .librechat-mobile-index.html
chmod 644 .librechat-mobile-index.html
if [ -f compose.sidebar.yaml ] && [ -f .librechat-sidebar-index.html ]; then
    cp "$task_mobile_backup/index.new" .librechat-sidebar-index.html
    chmod 644 .librechat-sidebar-index.html
fi
run_compose config --quiet
run_compose up -d --no-deps --force-recreate librechat
run_compose exec -T librechat node -e '
    const { createHash } = require("node:crypto");
    (async () => {
        const revision = process.argv[1];
        for (let attempt = 0; attempt < 60; attempt++) {
            try {
                const read = async path => {
                    const response = await fetch("http://127.0.0.1:3080" + path, { signal: AbortSignal.timeout(3000) });
                    if (!response.ok) throw Error("Mobile resource unavailable");
                    return response.text();
                };
                const html = await read("/c/new");
                if (!html.includes(`xwork-mobile-composer.js?v=${revision}`)) throw Error("Mobile HTML not active");
                const parts = await Promise.all(["xwork-mobile-viewport.js", "xwork-mobile-viewport.css", "xwork-mobile-composer.js"].map(name => read("/" + name + "?v=" + revision)));
                if (createHash("sha256").update(parts.join("")).digest("hex") !== revision) throw Error("Mobile asset revision mismatch");
                return;
            } catch {}
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        throw Error("Mobile HTML and assets did not recover");
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
' "$task_mobile_revision"
task_mobile_complete=1
printf 'iPhone viewport and touch-opened attachment menu configured. Backup: %s\n' "$task_mobile_backup"
