// Run in the pinned container, with sidebar-layout.js on stdin.
const fs = require('node:fs');
const revision = process.argv[1];
const script = fs.readFileSync(0, 'utf8');
const source = fs.readFileSync('/app/client/dist/index.html', 'utf8');
if (require('/app/package.json').version !== 'v0.8.9' && require('/app/package.json').version !== '0.8.9') {
    throw new Error('Review the native sidebar setting before updating this LibreChat version.');
}
if (!/^[a-f0-9]{64}$/.test(revision) || /<\/script/i.test(script)
    || !script.includes("'mobileDrawerStrip'") || source.split('<head>').length !== 2 || source.split('</head>').length !== 2
    || !/<div\s+id=["']root["']/.test(source)) {
    throw new Error('Unsupported chat HTML or sidebar bootstrap; nothing was generated.');
}
const httpAsset = source.match(/<link\b[^>]*\bhref="(?:\.\/|\/)?(assets\/http-client\.[A-Za-z0-9_-]+\.js)"[^>]*>/)?.[1];
if (!httpAsset) throw new Error('Expected the native HTTP client preload for this LibreChat version.');
const clean = source.replace(/\s*<!-- xwork-sidebar-layout:start -->[\s\S]*?<!-- xwork-sidebar-layout:end -->/g, '');
const bootstrap = `\n    <!-- xwork-sidebar-layout:start -->\n`
    + `    <script data-xwork-sidebar-layout="${revision}" data-http-client="/${httpAsset}">\n${script}\n    </script>\n`
    + `    <!-- xwork-sidebar-layout:end -->`;
// Keep the HTML charset declaration in the first kilobyte, ahead of this inline script.
process.stdout.write(clean.replace('</head>', () => bootstrap + '\n</head>'));
