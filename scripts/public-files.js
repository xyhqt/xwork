// Shared by local preview and Pages. Add new browser assets here.
import { readdirSync } from 'node:fs';
const parserFiles = ['cmaps', 'standard_fonts'].flatMap(dir =>
    readdirSync(new URL('../vendor/chat/' + dir + '/', import.meta.url), { withFileTypes: true })
        .filter(f => f.isFile() && /^(?:[a-z0-9_-]+\.(?:bcmap|ttf|pfb)|LICENSE[\w.-]*)$/i.test(f.name))
        .map(f => 'vendor/chat/' + dir + '/' + f.name).sort());
export const publicFiles = [
    'admin/trends.js', 'admin/reconcile.js', 'admin/dashboard.js', 'admin/accounts.js', 'admin/lite.js', 'admin/ops.js',
    ...['index.html', 'chat.css', 'chat.js', 'history.js', 'sw.js', 'plus.js', 'documents.js'].map(file => 'chat-lite/' + file),
    ...['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'maskable-512.png', 'apple-touch-icon.png'].map(file => 'chat-lite/' + file),
    'vendor/font-awesome-4.7.0.min.css', 'vendor/fontawesome-4.7.0.woff2', 'vendor/font-awesome-LICENSE',
    ...['markdown-it.min.js','index.js','heic-to.min.js','pdf.min.mjs','pdf.worker.min.mjs',
        'markdown-it-LICENSE','fflate-LICENSE','heic-to-LICENSE','pdfjs-dist-LICENSE'].map(file => 'vendor/chat/' + file),
    ...parserFiles,
    'index.html', 'home.css', 'home.js', 'tools.js', 'navigation.js', 'navigation.css',
    'image-config.js', 'image-auth.js', 'image-auth.css',
    'image-downloader.js', 'image-downloader.css',
    'chat-config.js', 'chat-shared.js', 'chat.js', 'chat.css',
    '404.html', 'admin-entry.js',
    'admin/index.html', 'admin/admin.js', 'admin/admin.css', 'admin/images.js',
    'vendor/supabase-2.120.0.js', 'vendor/supabase-LICENSE', 'vendor/README.md',
    'vendor/tailwind-3.4.17.min.css', 'vendor/tailwind-LICENSE',
];
