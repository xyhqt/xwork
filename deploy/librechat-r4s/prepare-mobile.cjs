// Run inside the pinned LibreChat container; writes only the derived HTML.
// Asset versions are content hashes so an installed PWA fetches the new fix.
const fs = require('node:fs');

function prepareMobileHTML(source, revision) {
    if (!/^[a-f0-9]{16,64}$/.test(revision)) throw new Error('Expected an asset content hash.');
    if (!/<div\s+id=["']root["']/.test(source)
        || source.split('</head>').length !== 2) {
        throw new Error('Unsupported LibreChat HTML shell; no compatibility file was generated.');
    }
    const marker = /\s*<!-- xwork-mobile-viewport:start -->[\s\S]*?<!-- xwork-mobile-viewport:end -->/g;
    const clean = source.replace(marker, '');
    const assets = `\n    <!-- xwork-mobile-viewport:start -->\n`
        + `    <link rel="stylesheet" href="xwork-mobile-viewport.css?v=${revision}" />\n`
        + `    <script defer src="xwork-mobile-viewport.js?v=${revision}"></script>\n`
        + `    <script defer src="xwork-mobile-composer.js?v=${revision}"></script>\n`
        + `    <!-- xwork-mobile-viewport:end -->\n  `;
    return clean.replace('</head>', `${assets}</head>`);
}

module.exports = { prepareMobileHTML };
if (process.argv[1] === 'xwork-pwa-shell') {
    const active = fs.readFileSync('/app/client/dist/index.html', 'utf8');
    const sidebar = active.match(/<!-- xwork-sidebar-layout:start -->[\s\S]*?<!-- xwork-sidebar-layout:end -->/);
    const source = fs.readFileSync(0, 'utf8');
    const html = sidebar ? source.replace('<head>', () => '<head>' + sidebar[0]) : source;
    process.stdout.write(prepareMobileHTML(html, process.argv[2]));
} else if (!module.parent && (require.main === module || process.argv[1] === '-')) {
    const source = fs.readFileSync(process.argv[3] || '/app/client/dist/index.html', 'utf8');
    process.stdout.write(prepareMobileHTML(source, process.argv[2]));
}
