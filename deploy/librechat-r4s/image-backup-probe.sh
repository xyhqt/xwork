#!/bin/sh
# R4S: one synthetic R2 image, one verified upload now and one on the following day.
set -eu
umask 077
project=$(CDPATH= cd "$(dirname "$0")" && pwd)
cd "$project"
state=$project/.image-probe
mkdir -p "$state"
exec 9>"$state/lock"
flock -n 9 || exit 0
[ ! -f "$state/unattended.ok" ] || exit 0
day=$(TZ=JST-9 date +%F)
if [ -f "$state/first.ok" ]; then
    read -r first_day first_hash < "$state/first.ok"
    [ "$day" != "$first_day" ] || exit 0
    marker=unattended
else
    marker=first
fi
tmp=$(mktemp -d "$state/run.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' INT TERM HUP
name="probe-$day-$(cat /proc/sys/kernel/random/uuid).png"
docker exec -i -w /app xwork-chat-librechat-1 node - < "$project/image-backup-probe.cjs" > "$tmp/$name"
sha=$(sha256sum "$tmp/$name" | cut -d ' ' -f 1)
[ -z "${first_hash:-}" ] || [ "$first_hash" = "$sha" ]
pan=$project/backup-bin/aliyunpan
mkdir "$tmp/download"
dest=/Xwork-Chat-Backup/probe
# CLI can report an operation error without a nonzero exit code.
# Only a new download matching the original can advance the checkpoint.
cd "$project/backup-bin"
"$pan" mkdir /Xwork-Chat-Backup > "$tmp/cli.log" 2>&1 || :
"$pan" mkdir "$dest" >> "$tmp/cli.log" 2>&1 || :
"$pan" upload --np --retry 1 --norapid "$tmp/$name" "$dest" >> "$tmp/cli.log" 2>&1
"$pan" download --np --retry 1 --saveto "$tmp/download" "$dest/$name" >> "$tmp/cli.log" 2>&1
restored=$(find "$tmp/download" -type f -name "$name")
[ -f "$restored" ] && cmp -s "$restored" "$tmp/$name" || { echo 'Cloud round-trip verification failed' >&2; exit 1; }
printf '%s %s\n' "$day" "$sha" > "$tmp/ok"
mv "$tmp/ok" "$state/$marker.ok"
printf 'Verified %s %s %s\n' "$marker" "$day" "$sha"
