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
exec 9>.pwa-release.lock
flock -n 9 || { echo "Another mobile release is active." >&2; exit 1; }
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
# Keep the compiled client in its own immutable directory. The backed-up
# compose file points to the previous release during rollback.
task_mobile_dist=
if [ -f "$task_mobile_source/pwa-client.tar.gz" ]; then
    (cd "$task_mobile_source" && sha256sum -c pwa-client.sha256)
    task_mobile_dist=$(mktemp -d .pwa-client.XXXXXX)
    tar -xzf "$task_mobile_source/pwa-client.tar.gz" -C "$task_mobile_dist"
    test -s "$task_mobile_dist/sw.js" && test -s "$task_mobile_dist/index.html"
    # Nested read-only binds need existing targets inside the read-only dist mount.
    for task_mobile_file in mobile-viewport.js mobile-viewport.css mobile-composer.js; do
        cp "$task_mobile_source/$task_mobile_file" "$task_mobile_dist/xwork-$task_mobile_file"
    done
    chmod 755 "$task_mobile_dist"
    chmod -R a+rX "$task_mobile_dist"
    task_mobile_revision=$(cat "$task_mobile_dist/index.html" "$task_mobile_source/mobile-viewport.js" "$task_mobile_source/mobile-viewport.css" "$task_mobile_source/mobile-composer.js" | sha256sum | cut -d ' ' -f 1)
    run_compose exec -T librechat node -e "$(cat "$task_mobile_source/prepare-mobile.cjs")" xwork-pwa-shell "$task_mobile_revision" < "$task_mobile_dist/index.html" > "$task_mobile_backup/index.new"
elif [ -f compose.mobile.yaml ]; then
    task_mobile_dist=$(sed -n 's|^      - \./\(\.pwa-client\.[A-Za-z0-9]*\):/app/client/dist:ro$|\1|p' compose.mobile.yaml)
fi
if [ ! -f "$task_mobile_backup/index.new" ]; then
    run_compose exec -T librechat node - "$task_mobile_revision" < "$task_mobile_source/prepare-mobile.cjs" > "$task_mobile_backup/index.new"
fi
cp "$task_mobile_source/compose.mobile.yaml" "$task_mobile_backup/compose.new"
if [ -n "$task_mobile_dist" ]; then
    test -d "$task_mobile_dist"
    printf '      - ./%s:/app/client/dist:ro\n' "$task_mobile_dist" >> "$task_mobile_backup/compose.new"
fi
# Keep the authenticated preview route together with its versioned implementation.
if [ -f "$task_mobile_source/chatgpt-share.cjs" ]; then
    task_import_dir=$(mktemp -d .chatgpt-share.XXXXXX)
    cp "$task_mobile_source/chatgpt-share.cjs" "$task_import_dir/xwork-chatgpt-share.cjs"
    run_compose exec -T librechat node - xwork-prepare-import < "$task_import_dir/xwork-chatgpt-share.cjs" > "$task_import_dir/convos.js"
    test -s "$task_import_dir/convos.js"
    run_compose exec -T librechat node --check < "$task_import_dir/convos.js"
    chmod 755 "$task_import_dir"
    chmod 644 "$task_import_dir"/*.js "$task_import_dir"/*.cjs
    for task_import_file in convos.js xwork-chatgpt-share.cjs; do
        printf '      - ./%s/%s:/app/api/server/routes/%s:ro\n' "$task_import_dir" "$task_import_file" "$task_import_file" >> "$task_mobile_backup/compose.new"
    done
elif [ -f compose.mobile.yaml ]; then
    sed -n '/^      - \.\/\.chatgpt-share\.[a-zA-Z0-9]*\//p' compose.mobile.yaml >> "$task_mobile_backup/compose.new"
fi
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
cp "$task_mobile_backup/compose.new" compose.mobile.yaml
for task_mobile_file in mobile-viewport.js mobile-viewport.css mobile-composer.js; do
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
        const revision = process.argv[1], assetHash = process.argv[2];
        for (let attempt = 0; attempt < 60; attempt++) {
            try {
                const read = async path => {
                    const response = await fetch("http://127.0.0.1:3080" + path, { signal: AbortSignal.timeout(3000) });
                    if (!response.ok) throw Error("Mobile resource unavailable");
                    return response.text();
                };
                const html = await read("/c/new");
                if (!html.includes(`xwork-mobile-composer.js?v=${revision}`)) throw Error("Mobile HTML not active");
                const script = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1];
                if (!script) throw Error("Missing chat entry module");
                const bundle = await read(new URL(script, "http://127.0.0.1:3080/").pathname);
                if (bundle.trimStart().startsWith("<") || !bundle.length) throw Error("Chat entry module unavailable");
                const parts = await Promise.all(["xwork-mobile-viewport.js", "xwork-mobile-viewport.css", "xwork-mobile-composer.js"].map(name => read("/" + name + "?v=" + revision)));
                if (createHash("sha256").update(parts.join("")).digest("hex") !== assetHash) throw Error("Mobile asset revision mismatch");
                return;
            } catch {}
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        throw Error("Mobile HTML and assets did not recover");
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
' "$task_mobile_revision" "$(cat "$task_mobile_source/mobile-viewport.js" "$task_mobile_source/mobile-viewport.css" "$task_mobile_source/mobile-composer.js" | sha256sum | cut -d ' ' -f 1)"
task_mobile_complete=1
printf 'iPhone viewport and touch-opened attachment menu configured. Backup: %s\n' "$task_mobile_backup"

if [ -f "$task_mobile_source/maintain-pwa-releases.cjs" ]; then
    # Maintenance failure must never roll back a healthy deployment.
    task_mobile_live=$(run_compose ps -q librechat)
    task_mobile_mount=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/client/dist"}}{{.Source}}{{end}}{{end}}' "$task_mobile_live")
    task_mobile_prior=
    if [ -f "$task_mobile_backup/compose.mobile.yaml" ]; then
        task_mobile_prior=$(sed -n 's|^      - \./\(\.pwa-client\.[a-zA-Z0-9]*\):/app/client/dist:ro$|\1|p' "$task_mobile_backup/compose.mobile.yaml")
    fi
    if [ "$task_mobile_mount" = "$PWD/$task_mobile_dist" ] && [ -n "$task_mobile_dist" ]; then
        docker run --rm --network none --read-only --user 0:0 --cap-drop ALL --cap-add DAC_OVERRIDE --cap-add FOWNER --security-opt no-new-privileges \
            -v "$PWD:/project" -v "$task_mobile_source/maintain-pwa-releases.cjs:/maintenance.cjs:ro" \
            --entrypoint node "$(docker inspect -f '{{.Image}}' "$task_mobile_live")" /maintenance.cjs "$task_mobile_dist" "$task_mobile_prior"
    fi
fi
