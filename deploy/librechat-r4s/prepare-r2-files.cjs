// Run inside the pinned LibreChat container. Writes a derived route to stdout.
// v0.8.9 only refreshes S3 links for the legacy global storage strategy and
// caches that check for 30 minutes, longer than our five-minute signed links.
// Preserve the native owner-scoped list and refresh its S3 files on each read.
const fs = require('node:fs');
const target = process.argv[2] ?? 'files';
if (!['files', 'messages'].includes(target)) throw new Error('Expected files or messages.');
const sourcePath = target === 'files' ? '/app/api/server/routes/files/files.js'
  : '/app/api/server/routes/messages.js';
const source = fs.readFileSync(sourcePath, 'utf8');
const replacements = target === 'files' ? [
  [
    '      fileStrategy: req.config?.fileStrategy,',
    '      fileStrategy: req.config?.fileStrategies?.image ?? req.config?.fileStrategy,',
  ],
  [
    '        getLogStores,\n        logger,',
    '        // Short R2 links must be checked on every owner-scoped list read.\n' +
      '        getLogStores: () => ({ get: async () => false, set: async () => {} }),\n' +
      '        logger,',
  ],
] : [
  [
    "const db = require('~/models');",
    "const db = require('~/models');\nconst { refreshR2MessageResponse } = require('./r2-refresh.cjs');",
  ],
  [
    '    res.status(200).json(response);',
    '    res.status(200).json(await refreshR2MessageResponse(req.user.id, response));',
  ],
  [
    '    res.status(200).json(await previewToolCalls(messages));',
    '    res.status(200).json(await refreshR2MessageResponse(req.user.id, await previewToolCalls(messages)));',
  ],
];
let result = source;
for (const [before, after] of replacements) {
  if (result.split(before).length !== 2) {
    throw new Error('Unsupported LibreChat file-list route; no compatibility file was generated.');
  }
  result = result.replace(before, after);
}
process.stdout.write(result);
