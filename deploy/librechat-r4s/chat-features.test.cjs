const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TEXT_MODELS, SYSTEM_AGENTS, featurePlan, buildConfig, buildCompose, readFrame } = require('./chat-features.cjs');
const env = { OPENAI_API_KEY: 'sk-test-not-a-real-key' };
const original = {
  version: '1.3.19', interface: { customWelcome: 'Xwork', fileSearch: false },
  modelSpecs: { list: TEXT_MODELS.map(model => ({ name: model, label: model,
    preset: { endpoint: 'openAI', model } })) },
  fileStrategies: { default: 'local', image: 's3' },
  fileConfig: { serverFileSizeLimit: 5, endpoints: { openAI: { fileLimit: 3 } } },
  registration: { socialLogins: ['openid'] },
};

test('existing users keep Luna, model ordering, SSO, and R2 while agents become reachable', () => {
  const before = structuredClone(original), result = buildConfig(original, env);
  assert.deepEqual(original, before);
  assert.deepEqual(result.modelSpecs.list.map(spec => spec.preset.agent_id), SYSTEM_AGENTS.map(agent => agent.id));
  assert.ok(result.modelSpecs.list.every(spec => spec.preset.endpoint === 'agents' && !('model' in spec.preset)));
  assert.deepEqual(SYSTEM_AGENTS.map(agent => agent.model), TEXT_MODELS);
  assert.ok(SYSTEM_AGENTS.every(agent => agent.tools.includes('image_gen_oai') && agent.tools.includes('web_search')));
  assert.deepEqual(result.modelSpecs.list.filter(spec => spec.default).map(spec => spec.name), ['gpt-6-luna']);
  assert.deepEqual(result.modelSpecs.addedEndpoints, ['agents']);
  assert.equal(result.interface.modelSelect, true);
  assert.equal(result.interface.bookmarks, true);
  assert.deepEqual(result.fileStrategies, before.fileStrategies);
  assert.deepEqual(result.registration, before.registration);
  assert.deepEqual(result.fileConfig.endpoints.openAI, result.fileConfig.endpoints.agents);
  assert.equal(result.fileConfig.imageGeneration.percentage, 100);
  assert.equal(result.endpoints.all.titleConvo, true);
  assert.equal(result.endpoints.all.titleEndpoint, 'openAI');
  assert.equal(result.endpoints.all.titleModel, 'gpt-5.4-mini');
});

test('native title pipeline can format its input/output before passing convo to the title prompt', () => {
  const title = buildConfig(original, env).endpoints.all;
  // @librechat/agents Run.generateTitle invokes the transcript template with
  // input/output, then passes its result as convo to the completion prompt.
  const format = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => {
    assert.ok(Object.hasOwn(values, key), `Unavailable native title variable: ${key}`);
    return values[key];
  });
  const conversation = format(title.titlePromptTemplate, {
    input: '请给我周末散步建议', output: '去公园散步吧',
  });
  const prompt = format(title.titlePrompt, { convo: conversation });
  assert.ok(prompt.includes('请给我周末散步建议'));
  assert.ok(prompt.includes('去公园散步吧'));
});

test('missing optional keys hide vendors and use keyless search and extraction together', () => {
  const result = buildConfig(original, { ...env, ANTHROPIC_API_KEY: '', GOOGLE_KEY: 'user_provided' });
  assert.deepEqual(featurePlan(env).endpoints, ['openAI', 'agents']);
  assert.deepEqual(result.endpoints.agents.allowedProviders, ['openAI']);
  assert.equal(result.webSearch.searchProvider, 'keenable');
  assert.equal(result.webSearch.scraperProvider, 'keenable');
  assert.equal(result.webSearch.keenableSearchOptions.attributionTitle, 'Xwork');
  assert.equal(result.webSearch.keenableScraperOptions.attributionTitle, 'Xwork');
});

test('adding provider keys exposes only configured vendors without leaking their values', () => {
  const configured = { ...env, ANTHROPIC_API_KEY: 'secret-anthropic-test', GOOGLE_KEY: 'secret-google-test',
    TAVILY_API_KEY: 'secret-tavily-test' };
  const result = buildConfig(original, configured);
  assert.deepEqual(featurePlan(configured).endpoints, ['openAI', 'agents', 'anthropic', 'google']);
  assert.deepEqual(result.modelSpecs.addedEndpoints, ['agents', 'anthropic', 'google']);
  assert.deepEqual(result.endpoints.agents.allowedProviders, ['openAI', 'anthropic', 'google']);
  assert.equal(result.webSearch.searchProvider, 'tavily');
  assert.equal(result.webSearch.scraperProvider, 'tavily');
  assert.equal(result.webSearch.tavilyApiKey, '${TAVILY_API_KEY}');
  for (const value of Object.values(configured)) assert.ok(!JSON.stringify(result).includes(value));
});

test('removed document and code features stay disabled even if the input enabled them', () => {
  const input = structuredClone(original);
  input.interface.runCode = true; input.interface.fileSearch = true;
  input.endpoints = { agents: { capabilities: ['execute_code', 'file_search', 'context', 'ocr'] } };
  const result = buildConfig(input, env);
  assert.equal(result.interface.runCode, false);
  assert.equal(result.interface.fileSearch, false);
  assert.deepEqual(result.endpoints.agents.capabilities, ['tools', 'web_search']);
  assert.deepEqual(result.includedTools, ['image_gen_oai']);
  assert.equal(result.fileConfig.endpoints.agents.totalSizeLimit, 50);
  assert.ok(result.fileConfig.endpoints.agents.supportedMimeTypes.some(pattern => new RegExp(pattern).test('video/mp4')));
  assert.deepEqual(result.interface.agents, { use: true, create: true, share: false, public: false });
});

test('compose changes preserve authentication, image, mounts and resource limits', () => {
  const input = { name: 'xwork-chat', services: { librechat: { image: 'pinned-image',
    environment: { OPENID_CLIENT_SECRET: '${OPENID_CLIENT_SECRET}', ALLOW_REGISTRATION: 'false',
      REFRESH_TOKEN_EXPIRY: '2592000000' },
    volumes: ['./librechat.yaml:/app/librechat.yaml:ro'], mem_limit: '1536m' } } };
  const result = buildCompose(input);
  assert.equal(result.services.librechat.image, 'pinned-image');
  assert.deepEqual(result.services.librechat.volumes, input.services.librechat.volumes);
  assert.equal(result.services.librechat.mem_limit, '1536m');
  assert.equal(result.services.librechat.environment.OPENID_CLIENT_SECRET, '${OPENID_CLIENT_SECRET}');
  assert.equal(result.services.librechat.environment.ALLOW_REGISTRATION, 'false');
  assert.equal(result.services.librechat.environment.REFRESH_TOKEN_EXPIRY, '2592000000');
  assert.equal(result.services.librechat.environment.IMAGE_GEN_OAI_API_KEY, '${IMAGE_GEN_OAI_API_KEY:-${OPENAI_API_KEY}}');
  assert.equal(input.services.librechat.environment.TAVILY_API_KEY, undefined);
});

test('reapplying the same feature settings is idempotent', () => {
  const configured = { ...env, GOOGLE_KEY: 'google-test-key' };
  const first = buildConfig(original, configured);
  assert.deepEqual(buildConfig(first, configured), first);
});

test('removing a vendor key removes it from both endpoint and agent menus', () => {
  const first = buildConfig(original, { ...env, GOOGLE_KEY: 'google-test-key' });
  const removed = buildConfig(first, env);
  assert.deepEqual(featurePlan(env).endpoints, ['openAI', 'agents']);
  assert.deepEqual(removed.modelSpecs.addedEndpoints, ['agents']);
  assert.deepEqual(removed.endpoints.agents.allowedProviders, ['openAI']);
});

test('frames count bytes, allow non-ASCII comments, and reject truncation', () => {
  const environment = '# 私密配置\nOPENAI_API_KEY=sk-test\n', source = 'version: 1.3.19\n';
  const bytes = Buffer.from(Buffer.byteLength(environment) + '\n' + environment + source);
  assert.deepEqual(readFrame(bytes), { environment, yaml: source });
  assert.throws(() => readFrame(Buffer.from('999\nshort')));
  assert.throws(() => readFrame(Buffer.from('bad\nshort')));
});

test('an unavailable OpenAI key fails before changing any deployment', () => {
  assert.throws(() => featurePlan({}), /existing OpenAI/);
  assert.throws(() => featurePlan({ OPENAI_API_KEY: '${OPENAI_API_KEY}' }), /existing OpenAI/);
});

test('a key accidentally pasted as a model is rejected without including its value', () => {
  const mistakenKey = 'sk-private-value-in-wrong-field';
  assert.throws(() => featurePlan({ ...env, IMAGE_GEN_OAI_MODEL: mistakenKey }), error => {
    assert.ok(!error.message.includes(mistakenKey));
    return /model identifier/.test(error.message);
  });
});
