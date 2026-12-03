#!/bin/sh
# Read-only device checks. Does not install packages, pull images or change networking.
set -eu
printf '%s\n' 'Checking R4S deployment prerequisites...'
case "$(uname -m)" in
    aarch64|arm64) ;;
    *) printf '%s\n' 'A 64-bit ARM system (aarch64/arm64) is required.' >&2; exit 1 ;;
esac
command -v docker >/dev/null 2>&1 || { printf '%s\n' 'Docker is not installed in this firmware.' >&2; exit 1; }
docker info >/dev/null 2>&1 || { printf '%s\n' 'Docker is installed but its daemon is unavailable.' >&2; exit 1; }
task_compose_version=$(docker compose version --short 2>/dev/null) || {
    printf '%s\n' 'Docker Compose plugin v2+ is required.' >&2; exit 1;
}
if ! printf '%s\n' "$task_compose_version" | awk -F. '{gsub(/^v/, "", $1); exit !($1 >= 2)}'; then
    printf '%s\n' 'Docker Compose plugin v2+ is required.' >&2
    exit 1
fi
task_docker_root=$(docker info --format '{{.DockerRootDir}}')
[ -d "$task_docker_root" ] || { printf '%s\n' 'Docker data directory is not accessible on this host.' >&2; exit 1; }
printf 'Docker data directory: %s\n' "$task_docker_root"
df -h "$task_docker_root"
task_free_kib=$(df -Pk "$task_docker_root" | awk 'END {print $4}')
if [ "$task_free_kib" -lt 6291456 ]; then
    printf '%s\n' 'Keep at least 6 GiB free for image extraction, updates and container data.' >&2
    exit 1
fi
if [ -r /proc/meminfo ]; then
    awk '/MemTotal:|MemAvailable:/ {print}' /proc/meminfo
fi
printf 'Docker Compose: %s\n' "$task_compose_version"
printf '%s\n' 'Device checks passed. Connection settings and actual service operation still need validation.'
