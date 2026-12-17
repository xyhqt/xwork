import { createServer } from 'node:http';
import { watch, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { publicFiles } from './public-files.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const eventsPath = '/__xwork_dev/events';
const clientPath = '/__xwork_dev/client.js';
const client = `(() => {
    const events = new EventSource('${eventsPath}');
    let version;
    events.onmessage = event => {
        if (version !== undefined && event.data !== version) location.reload();
        version = event.data;
    };
})();\n`;
const types = { '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.mjs': 'text/javascript', '.ttf': 'font/ttf', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

export async function startServer({ directory = projectRoot, liveReload = true, port = 4173 } = {}) {
    const allowed = new Set(publicFiles);
    if (!liveReload) allowed.add('asset-manifest.json');
    const clients = new Set();
    const watchers = [];
    let version = Date.now();
    let reloadTimer;
    const server = createServer(async (request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        if (!['GET', 'HEAD'].includes(request.method)) {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end();
            return;
        }
        let pathname;
        try { pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); }
        catch { response.writeHead(400).end('Bad request'); return; }
        if (liveReload && pathname === clientPath) {
            response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : client);
            return;
        }
        if (liveReload && pathname === eventsPath) {
            response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
            if (request.method === 'HEAD') { response.end(); return; }
            response.write(`retry: 1000\ndata: ${version}\n\n`);
            clients.add(response);
            response.on('close', () => clients.delete(response));
            return;
        }
        if (pathname === '/chat-lite') {response.writeHead(302,{Location:'/chat-lite/'}).end();return;}
        if (pathname === '/admin') {
            response.writeHead(302, { Location: '/admin/' }).end();
            return;
        }
        const file = pathname === '/chat-lite/' ? 'chat-lite/index.html' : pathname === '/' ? 'index.html' : pathname === '/admin/' ? 'admin/index.html' : pathname.slice(1);
        if (!allowed.has(file)) { response.writeHead(404).end('Not found'); return; }
        try {
            let body = await readFile(path.join(directory, file));
            if (liveReload && file.endsWith('.html')) {
                body = Buffer.from(body.toString().replace('</body>', `<script src="${clientPath}"></script></body>`));
            }
            const type = types[path.extname(file)] || 'text/plain';
            response.writeHead(200, { 'Content-Type': type === 'image/png' ? type : type + '; charset=utf-8', 'Content-Length': body.length });
            response.end(request.method === 'HEAD' ? undefined : body);
        } catch (error) {
            response.writeHead(error.code === 'ENOENT' ? 404 : 500).end('Unable to read asset');
        }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
    const close = () => {
        clearTimeout(reloadTimer);
        watchers.forEach(watcher => watcher.close());
        clients.forEach(response => response.end());
        const closed = new Promise(resolve => server.close(resolve));
        server.closeAllConnections();
        return closed;
    };
    if (liveReload) {
        try {
            // Watch directories so atomic editor saves also trigger a refresh.
            for (const dir of new Set(publicFiles.map(file => path.posix.dirname(file)))) {
                if (!existsSync(path.join(directory, dir))) continue;
                const watcher = watch(path.join(directory, dir), (_, filename) => {
                    const file = filename && path.posix.join(dir, filename.toString());
                    if (!allowed.has(file) || !/\.(html|js|css)$/.test(file)) return;
                    clearTimeout(reloadTimer);
                    reloadTimer = setTimeout(() => {
                        version++;
                        clients.forEach(response => response.write(`data: ${version}\n\n`));
                    }, 150);
                });
                watcher.on('error', error => { console.error(error); void close(); });
                watchers.push(watcher);
            }
        } catch (error) { await close(); throw error; }
    }
    return { url: `http://127.0.0.1:${server.address().port}`, close };
}

async function main() {
    const preview = process.argv.includes('--preview');
    const portArg = process.argv.find(arg => arg.startsWith('--port='));
    const port = portArg ? Number(portArg.slice(7)) : 4173;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be an integer from 1 to 65535');
    const directory = preview ? path.join(projectRoot, '_site') : projectRoot;
    if (!existsSync(path.join(directory, 'index.html'))) throw new Error('Run npm run build before preview');
    const site = await startServer({ directory, liveReload: !preview, port });
    let stopping = false;
    let compiler;
    const stop = async (code = 0) => {
        if (stopping) return;
        stopping = true;
        process.exitCode = code;
        compiler?.kill('SIGTERM');
        await site.close();
    };
    process.once('SIGINT', () => void stop());
    process.once('SIGTERM', () => void stop());
    if (!preview) {
        compiler = spawn(process.execPath, [
            fileURLToPath(new URL('../node_modules/tailwindcss/lib/cli.js', import.meta.url)),
            '--input', 'styles/tailwind.css', '--output', 'vendor/tailwind-3.4.17.min.css', '--watch=always', '--minify',
        ], { cwd: projectRoot, stdio: 'inherit' });
        compiler.once('error', error => { console.error(error.message); void stop(1); });
        compiler.once('exit', code => { if (!stopping) void stop(code || 1); });
    }
    console.log(`${preview ? 'Build preview' : 'Development (auto reload)'}: ${site.url}`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
