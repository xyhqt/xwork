// Run with the data-provider version shipped in the pinned LibreChat image.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const { configSchema } = require('librechat-data-provider');
const { buildConfig, buildCompose, ENVIRONMENT } = require('./chat-features.cjs');
const base = yaml.load(fs.readFileSync(path.join(__dirname, 'librechat.yaml'), 'utf8'));
const compose = yaml.load(fs.readFileSync(path.join(__dirname, 'compose.yaml'), 'utf8'));
for (const extra of [{}, { TAVILY_API_KEY: 'tvly-test-fake' },
  { ANTHROPIC_API_KEY: 'anthropic-test-fake', GOOGLE_KEY: 'google-test-fake' }]) {
  const candidate = buildConfig(base, { OPENAI_API_KEY: 'sk-test-fake', ...extra });
  const checked = configSchema.parse(candidate);
  assert.deepEqual(checked.endpoints.agents.capabilities, ['tools', 'web_search']);
  assert.equal(checked.modelSpecs.addedEndpoints[0], 'agents');
  assert.equal(checked.modelSpecs.list[0].preset.model, 'gpt-6-luna');
  assert.equal(checked.modelSpecs.list[0].default, true);
  assert.equal(checked.fileConfig.imageGeneration.percentage, 100);
}
for (const [key, value] of Object.entries(ENVIRONMENT)) {
  assert.equal(compose.services.librechat.environment[key], value);
}
assert.deepEqual(buildCompose(compose), compose);
console.log('Chat features accepted by the pinned configuration schema; Compose environment mapping matches.');
