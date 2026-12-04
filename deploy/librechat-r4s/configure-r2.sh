#!/bin/sh
# Prepare private R2 credentials and a derived LibreChat configuration.
# This does not create cloud resources, restart containers or migrate files.
set -eu
cd "$(dirname "$0")"
umask 077

for task_r2_command in docker stty grep mktemp ln; do
    command -v "$task_r2_command" >/dev/null 2>&1 || {
        printf 'Missing command: %s\n' "$task_r2_command" >&2
        exit 1
    }
done
for task_r2_path in .r2.env .librechat-r2.yaml .librechat-r2-files.js .librechat-r2-messages.js; do
    if [ -e "$task_r2_path" ] || [ -L "$task_r2_path" ]; then
        printf '%s already exists; no settings were changed.\n' "$task_r2_path" >&2
        exit 1
    fi
done
[ -f librechat.yaml ] && [ ! -L librechat.yaml ] || {
    printf '%s\n' 'librechat.yaml must be a regular file.' >&2
    exit 1
}

task_r2_config_tmp=$(mktemp .librechat-r2.tmp.XXXXXX)
task_r2_env_tmp=$(mktemp .r2.env.tmp.XXXXXX)
task_r2_route_tmp=$(mktemp .librechat-r2.tmp.XXXXXX)
task_r2_messages_tmp=$(mktemp .librechat-r2.tmp.XXXXXX)
task_r2_terminal=$(stty -g < /dev/tty)
task_r2_config_created=0
task_r2_route_created=0
task_r2_messages_created=0
task_r2_complete=0
cleanup() {
    stty "$task_r2_terminal" < /dev/tty 2>/dev/null || :
    rm -f "$task_r2_config_tmp" "$task_r2_env_tmp" "$task_r2_route_tmp" "$task_r2_messages_tmp"
    if [ "$task_r2_complete" = 0 ] && [ "$task_r2_config_created" = 1 ]; then
        rm -f .librechat-r2.yaml
    fi
    if [ "$task_r2_complete" = 0 ] && [ "$task_r2_route_created" = 1 ]; then
        rm -f .librechat-r2-files.js
    fi
    if [ "$task_r2_complete" = 0 ] && [ "$task_r2_messages_created" = 1 ]; then
        rm -f .librechat-r2-messages.js
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

# Reuse the installed version's YAML parser and configuration schema.
# Passing the source on stdin also works before and after the R2 overlay is active.
docker compose exec -T librechat node -e '
    const fs = require("fs"), yaml = require("js-yaml");
    const { configSchema } = require("librechat-data-provider");
    const config = yaml.load(fs.readFileSync(0, "utf8"));
    config.fileStrategies = { default: "local", ...config.fileStrategies, image: "s3" };
    configSchema.parse(config);
    process.stdout.write(yaml.dump(config));
' < librechat.yaml > "$task_r2_config_tmp"
docker compose exec -T librechat node < prepare-r2-files.cjs > "$task_r2_route_tmp"
docker compose exec -T librechat node --check < "$task_r2_route_tmp"
docker compose exec -T librechat node - messages < prepare-r2-files.cjs > "$task_r2_messages_tmp"
docker compose exec -T librechat node --check < "$task_r2_messages_tmp"
docker compose exec -T librechat node --check < r2-refresh.cjs

read_value() {
    printf '%s (hidden), then press Enter: ' "$1" > /dev/tty
    stty -echo < /dev/tty
    IFS= read -r task_r2_input < /dev/tty
    stty "$task_r2_terminal" < /dev/tty
    printf '\n' > /dev/tty
}

read_value 'R2 S3 endpoint URL'
task_r2_endpoint=$task_r2_input
printf '%s\n' "$task_r2_endpoint" | grep -Eq '^https://[a-f0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$' || {
    printf '%s\n' 'Expected the R2 HTTPS S3 endpoint without a bucket or trailing slash.' >&2
    exit 1
}
read_value 'R2 bucket name'
task_r2_bucket=$task_r2_input
printf '%s\n' "$task_r2_bucket" | grep -Eq '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$' || {
    printf '%s\n' 'Invalid R2 bucket name.' >&2
    exit 1
}
read_value 'R2 S3 Access Key ID'
task_r2_access_key=$task_r2_input
printf '%s\n' "$task_r2_access_key" | grep -Eq '^[A-Za-z0-9_-]{16,128}$' || {
    printf '%s\n' 'Invalid S3 Access Key ID.' >&2
    exit 1
}
read_value 'R2 S3 Secret Access Key'
task_r2_secret_key=$task_r2_input
printf '%s\n' "$task_r2_secret_key" | grep -Eq '^[A-Za-z0-9_+/=-]{32,256}$' || {
    printf '%s\n' 'Invalid S3 Secret Access Key.' >&2
    exit 1
}

{
    printf 'AWS_ENDPOINT_URL=%s\n' "$task_r2_endpoint"
    printf 'AWS_BUCKET_NAME=%s\n' "$task_r2_bucket"
    printf 'AWS_ACCESS_KEY_ID=%s\n' "$task_r2_access_key"
    printf 'AWS_SECRET_ACCESS_KEY=%s\n' "$task_r2_secret_key"
    printf '%s\n' 'AWS_REGION=auto' 'AWS_FORCE_PATH_STYLE=true' 'S3_URL_EXPIRY_SECONDS=300'
} > "$task_r2_env_tmp"
unset task_r2_input task_r2_secret_key task_r2_access_key
chmod 644 "$task_r2_config_tmp"
chmod 644 "$task_r2_route_tmp"
chmod 644 "$task_r2_messages_tmp"
chmod 600 "$task_r2_env_tmp"
ln "$task_r2_config_tmp" .librechat-r2.yaml
task_r2_config_created=1
ln "$task_r2_route_tmp" .librechat-r2-files.js
task_r2_route_created=1
ln "$task_r2_messages_tmp" .librechat-r2-messages.js
task_r2_messages_created=1
ln "$task_r2_env_tmp" .r2.env
task_r2_complete=1
printf '%s\n' 'Prepared private R2 settings, image configuration and the compatibility routes. Service settings have not been switched.'
