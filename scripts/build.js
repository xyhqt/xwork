import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { publicFiles } from './public-files.js';

const root = fileURLToPath(new URL('../', import.meta.url));

export async function buildSite(output = path.join(root, '_site')) {
    const destination = path.resolve(output);
    if (destination === path.resolve(root) || path.resolve(root).startsWith(destination + path.sep) ||
        (destination.startsWith(root) && destination !== path.join(root, '_site'))) {
        throw new Error('Unsafe build directory');
    }
    await rm(destination, { recursive: true, force: true });
    const manifest = {};
    for (const file of publicFiles) {
        const target = path.join(destination, file);
        await mkdir(path.dirname(target), { recursive: true });
        await cp(path.join(root, file), target);
        if (/\.(css|mjs|js)$/.test(file)) {
            manifest[file] = createHash('sha256').update(await readFile(target)).digest('hex').slice(0, 16);
        }
    }
    for (const file of publicFiles.filter(file => file.endsWith('.html'))) {
        const html = await readFile(path.join(destination, file), 'utf8');
        const versioned = html.replace(/\b(src|href)=(['"])([^'"]+)\2/g, (match, attribute, quote, url) => {
            if (/^(?:[a-z]+:|\/\/|#)/i.test(url)) return match;
            const asset = url.split(/[?#]/)[0];
            if (!/\.(css|mjs|js)$/.test(asset)) return match;
            const relative = path.posix.normalize(asset.startsWith('/') ? asset.slice(1) : path.posix.join(path.posix.dirname(file), asset));
            if (!manifest[relative]) throw new Error(`Missing public asset in ${file}: ${asset}`);
            return `${attribute}=${quote}${asset}?v=${manifest[relative]}${quote}`;
        });
        await writeFile(path.join(destination, file), versioned);
    }
    await buildChatWorker(destination, manifest);
    await writeFile(path.join(destination, 'asset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    return destination;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    console.log(`Built site in ${await buildSite()}`);
}

// The offline fallback is generated from this build, never from a user's page.
async function buildChatWorker(destination, manifest) {
    const worker = 'chat-lite/sw.js';
    const entry = path.join(destination, 'chat-lite/index.html');
    const html = (await readFile(entry, 'utf8')).replace('<html ', '<html data-chat-worker ');
    await writeFile(entry, html);
    const paths = [
        'image-config.js', 'image-auth.js', 'vendor/supabase-2.120.0.js', 'vendor/chat/markdown-it.min.js',
        ...['chat.js', 'history.js', 'plus.js', 'chat.css', 'manifest.webmanifest', 'apple-touch-icon.png',
            'icon-192.png', 'icon-512.png', 'maskable-512.png'].map(name => 'chat-lite/' + name),
    ];
    const files = await Promise.all(paths.map(async file => {
        const hash = createHash('sha256').update(await readFile(path.join(destination, file))).digest('base64');
        const version = manifest[file] && !file.startsWith('vendor/') ? '?v=' + manifest[file] : '';
        return ['/' + file + version, 'sha256-' + hash];
    }));
    const template = await readFile(path.join(destination, worker), 'utf8');
    const version = createHash('sha256').update(template + html + JSON.stringify(files)).digest('hex').slice(0, 16);
    const fallback = html.replace('<html ', '<html data-offline-start ');
    const source = template.replace('null /* CHAT_BUILD */', () => JSON.stringify({ version, files, html: fallback }));
    await writeFile(path.join(destination, worker), source);
    manifest[worker] = createHash('sha256').update(source).digest('hex').slice(0, 16);
}
