import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
let checked = 0;
async function check(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (['node_modules', 'vendor', '_site'].includes(entry.name) || entry.name.startsWith('.')) continue;
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) await check(file);
        else if (/\.(?:js|cjs|sh)$/.test(file)) {
            const shell = file.endsWith('.sh');
            const result = spawnSync(shell ? 'sh' : process.execPath, [shell ? '-n' : '--check', file], { cwd: root, stdio: 'inherit' });
            if (result.error) throw result.error;
            if (result.status !== 0) process.exit(result.status || 1);
            checked++;
        }
    }
}
await check(root);
console.log(`Syntax checked ${checked} JavaScript and shell files`);
