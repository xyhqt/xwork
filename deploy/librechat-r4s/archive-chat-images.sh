#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
project=$(pwd)
mkdir -p .image-probe
if [ "${1:-}" = --status ]; then
    for file in nightly.status nightly.result; do
        if [ -f ".image-probe/$file" ]; then cat ".image-probe/$file"; fi
    done
    exit 0
fi
exec 8>.image-probe/archive.lock
flock -n 8 || { echo "Archive already running" >&2; exit 1; }
mode=${1:-nightly}
case "$mode" in
--video-drill|--local-only) [ -s .image-probe/first.ok ] || { echo 'First drive round trip is required.' >&2; exit 1; };;
--inspect|nightly) ;;
*) exit 2;;
esac
envfile=$(mktemp)
trap 'rm -f "$envfile"' EXIT
trap 'exit 1' INT TERM HUP
run_archive() {
    container=xwork-chat-librechat-1
    # Export only the two services needed by the backup job.
    docker exec "$container" node -e 'for(const k of ["MONGO_URI","AWS_BUCKET_NAME","AWS_ENDPOINT_URL","AWS_ACCESS_KEY_ID","AWS_SECRET_ACCESS_KEY"]){const v=process.env[k];if(!v||/[\r\n]/.test(v))process.exit(1);console.log(k+"="+v)}' > "$envfile" || return 1
    network=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$container" | head -n 1)
    test -n "$network" || return 1
    uploads=$(docker inspect -f '{{range .Mounts}}{{if and (eq .Type "volume") (eq .Destination "/app/uploads")}}{{.Name}}{{end}}{{end}}' "$container")
    test -n "$uploads" || return 1
    image=$(docker inspect -f '{{.Image}}' "$container") || return 1
    docker run --rm --init --user 0:0 --cap-drop ALL --security-opt no-new-privileges --env-file "$envfile" \
        --network "$network" --log-driver none -e NODE_PATH=/app/node_modules \
        -v "$uploads:/xwork-uploads:ro" -v "$project/archive-local-files.cjs:/app/archive-local-files.cjs:ro" \
        -v "$project/image-restore-drill.cjs:/app/image-restore-drill.cjs:ro" -v "$project/image-retention.cjs:/app/image-retention.cjs:ro" -v "$project/backup-bin:/pan" -v "$project/archive-chat-images.cjs:/app/archive-chat-images.cjs:ro" \
        --entrypoint node "$image" /app/archive-chat-images.cjs "$@"
}

if [ "$mode" != nightly ]; then
    run_archive "$@"
    exit $?
fi
record_status() {
    printf '%s %s attempt=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$attempt" > .image-probe/nightly.status.new
    mv .image-probe/nightly.status.new .image-probe/nightly.status
}
for attempt in 1 2 3; do
    record_status running
    if sh image-backup-probe.sh; then
        if [ ! -s .image-probe/unattended.ok ]; then record_status awaiting_next_day; exit 0; fi
        if run_archive >.image-probe/nightly.result.new; then
            cat .image-probe/nightly.result.new
            mv .image-probe/nightly.result.new .image-probe/nightly.result
            record_status success
            exit 0
        fi
        cat .image-probe/nightly.result.new
        mv .image-probe/nightly.result.new .image-probe/nightly.result
    fi
    record_status failed
    case "$attempt" in 1) sleep 60;; 2) sleep 180;; esac
done
exit 1
