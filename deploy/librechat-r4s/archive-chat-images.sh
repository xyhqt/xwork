#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
project=$(pwd)
if [ "${1:-}" != --inspect ]; then
    sh image-backup-probe.sh
    [ -s .image-probe/unattended.ok ] || exit 0
fi
exec 8>.image-probe/archive.lock
flock -n 8 || exit 0
envfile=$(mktemp)
trap 'rm -f "$envfile"' EXIT
trap 'exit 1' INT TERM HUP
container=xwork-chat-librechat-1
# Export only the two services needed by the backup job.
docker exec "$container" node -e 'for(const k of ["MONGO_URI","AWS_BUCKET_NAME","AWS_ENDPOINT_URL","AWS_ACCESS_KEY_ID","AWS_SECRET_ACCESS_KEY"]){const v=process.env[k];if(!v||/[\r\n]/.test(v))process.exit(1);console.log(k+"="+v)}' > "$envfile"
network=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$container" | head -n 1)
test -n "$network"
image=$(docker inspect -f '{{.Image}}' "$container")
docker run --rm --init --user 0:0 --cap-drop ALL --security-opt no-new-privileges --env-file "$envfile" \
    --network "$network" --log-driver none -e NODE_PATH=/app/node_modules \
    -v "$project/image-restore-drill.cjs:/app/image-restore-drill.cjs:ro" -v "$project/image-retention.cjs:/app/image-retention.cjs:ro" -v "$project/backup-bin:/pan" -v "$project/archive-chat-images.cjs:/app/archive-chat-images.cjs:ro" \
    --entrypoint node "$image" /app/archive-chat-images.cjs "$@"
