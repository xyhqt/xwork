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
const clean = source.replace(/\s*<!-- xwork-sidebar-layout:start -->[\s\S]*?<!-- xwork-sidebar-layout:end -->/g, '');
const bootstrap = `\n    <!-- xwork-sidebar-layout:start -->\n`
    + `    <script data-xwork-sidebar-layout="${revision}">\n${script}\n    </script>\n`
    + `    <!-- xwork-sidebar-layout:end -->`;
process.stdout.write(clean.replace('<head>', '<head>' + bootstrap));
