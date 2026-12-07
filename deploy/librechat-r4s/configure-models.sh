#!/bin/sh
# Run on the R4S: sh configure-models.sh [/root/xwork-chat]
set -eu
cd "${1:-/root/xwork-chat}"
umask 077
if [ -f .env ] && grep -Eq '^XWORK_CHAT_FEATURES=enabled$' .env; then
    printf '%s\n' 'Chat tools are configured; use configure-chat-features.sh to preserve their model menus.' >&2
    exit 1
fi

for task_model_file in .env librechat.yaml compose.yaml; do
    [ -f "$task_model_file" ] && [ ! -L "$task_model_file" ] || {
        printf 'Expected a regular file: %s\n' "$task_model_file" >&2
        exit 1
    }
done
set -- docker compose -f compose.yaml
task_model_configs=librechat.yaml
if [ -f compose.r2.yaml ]; then
    [ -f .librechat-r2.yaml ] && [ ! -L .librechat-r2.yaml ] || {
        printf '%s\n' 'R2 configuration is missing; no settings were changed.' >&2
        exit 1
    }
    set -- "$@" -f compose.r2.yaml
    task_model_configs="$task_model_configs .librechat-r2.yaml"
fi
if [ -f compose.admin-images.yaml ]; then
    set -- "$@" -f compose.admin-images.yaml
fi
if [ -f compose.entry.yaml ]; then
    set -- "$@" -f compose.entry.yaml
fi
if [ -f compose.mobile.yaml ] && [ -f .librechat-mobile-index.html ]; then set -- "$@" -f compose.mobile.yaml; fi
if [ -f compose.sidebar.yaml ] && [ -f .librechat-sidebar-index.html ]; then set -- "$@" -f compose.sidebar.yaml; fi
if [ -f .ai-admin-enabled ] && [ -f compose.ai.yaml ]; then set -- "$@" -f compose.ai.yaml; fi
"$@" config --quiet
task_model_backup=$(mktemp -d .model-order-backup.XXXXXX)
cp -p .env "$task_model_backup/.env"
for task_model_file in $task_model_configs; do
    cp -p "$task_model_file" "$task_model_backup/$task_model_file"
done
task_model_applied=0
task_model_complete=0
restore_models() {
    task_model_status=$?
    if [ "$task_model_applied" = 1 ] && [ "$task_model_complete" = 0 ]; then
        cp -p "$task_model_backup/.env" .env
        for task_model_file in $task_model_configs; do
            cp -p "$task_model_backup/$task_model_file" "$task_model_file"
        done
        "$@" up -d --no-deps --force-recreate librechat || :
        printf 'Model update failed; original settings restored from %s.\n' "$task_model_backup" >&2
    fi
    exit "$task_model_status"
}
trap 'restore_models "$@"' EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

# Validate every candidate before replacing any live file. Keep R2 settings.
for task_model_file in $task_model_configs; do
    "$@" exec -T librechat node -e '
        const fs = require("fs"), yaml = require("js-yaml");
        const { configSchema } = require("librechat-data-provider");
        const config = yaml.load(fs.readFileSync(0, "utf8"));
        const models = ["gpt-6-luna", "gpt-6.2-sol", "gpt-5.4", "gpt-5.4-mini"];
        if (config.modelSpecs?.list?.some(spec => !models.includes(spec.preset?.model))) {
            throw new Error("Unexpected model specs; review the current configuration first.");
        }
        config.interface = { ...config.interface, modelSelect: false };
        config.modelSpecs = { enforce: false, prioritize: true, list: models.map((model, order) => ({
            name: model, label: model, order, ...(order === 0 ? { default: true } : {}),
            preset: { endpoint: "openAI", model }
        })) };
        const checked = configSchema.parse(config);
        if (checked.modelSpecs?.list?.length !== 4 || !checked.modelSpecs.list[0].default) {
            throw new Error("This LibreChat version does not support the requested model configuration.");
        }
        process.stdout.write(yaml.dump(config));
    ' < "$task_model_file" > "$task_model_backup/$task_model_file.new"
    chmod 644 "$task_model_backup/$task_model_file.new"
done
awk '
    /^OPENAI_MODELS=/ { if (!found++) print "OPENAI_MODELS=gpt-6-luna,gpt-6.2-sol,gpt-5.4,gpt-5.4-mini"; next }
    { print }
    END { if (!found) print "OPENAI_MODELS=gpt-6-luna,gpt-6.2-sol,gpt-5.4,gpt-5.4-mini" }
' .env > "$task_model_backup/.env.new"
chmod 600 "$task_model_backup/.env.new"
task_model_applied=1
for task_model_file in $task_model_configs; do
    mv "$task_model_backup/$task_model_file.new" "$task_model_file"
done
mv "$task_model_backup/.env.new" .env
"$@" config --quiet
"$@" up -d --no-deps --force-recreate librechat
"$@" exec -T librechat node -e '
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
task_model_complete=1
printf 'Configured gpt-6-luna (default), gpt-6.2-sol, gpt-5.4, gpt-5.4-mini. Backup: %s\n' "$task_model_backup"
