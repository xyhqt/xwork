// Derive from the currently mounted server, preserving the image-admin hook.
const fs = require('node:fs');
let source = fs.readFileSync('/app/api/server/index.js', 'utf8');
// AI is a later overlay; keep this underlying entry independent of it.
source = source.replace("\nrequire('/app/api/server/routes/xwork-admin-ai.cjs').mount(app);", '')
  .replace("\n  await require('/app/api/server/routes/xwork-admin-ai.cjs').initialize();", '');
const anchor = 'const app = express();';
const hook = "require('./routes/xwork-entry.cjs').mount(app);";
if (source.split(anchor).length !== 2 || source.split(hook).length > 2) {
  throw new Error('Unsupported LibreChat server; no entry overlay generated.');
}
process.stdout.write(source.includes(hook) ? source : source.replace(anchor, `${anchor}\n${hook}`));
