'use strict';

const TEXT_MODELS = ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.4', 'gpt-5.4-mini'];
const OPTIONAL_PROVIDERS = { anthropic: 'ANTHROPIC_API_KEY', google: 'GOOGLE_KEY' };
const ENVIRONMENT = {
  ENDPOINTS: '${XWORK_CHAT_ENDPOINTS:-openAI}',
  IMAGE_GEN_OAI_API_KEY: '${IMAGE_GEN_OAI_API_KEY:-${OPENAI_API_KEY}}',
  IMAGE_GEN_OAI_MODEL: '${IMAGE_GEN_OAI_MODEL:-gpt-image-2.5-flare}',
  TAVILY_API_KEY: '${TAVILY_API_KEY:-}',
  ANTHROPIC_API_KEY: '${ANTHROPIC_API_KEY:-}',
  GOOGLE_KEY: '${GOOGLE_KEY:-}',
};

function hasKey(value) {
  return typeof value === 'string' && !!value.trim() &&
    !/^(user_provided|your[_ -].*|<.*>)$/i.test(value.trim()) && !value.includes('${');
}

function featurePlan(env) {
  if (!hasKey(env.OPENAI_API_KEY)) throw new Error('Configure the existing OpenAI API key first.');
  const imageModel = env.IMAGE_GEN_OAI_MODEL?.trim() || 'gpt-image-2.5-flare';
  if (!/^gpt-image-[A-Za-z0-9_.-]{1,100}$/.test(imageModel)) {
    throw new Error('Expected a GPT Image model identifier.');
  }
  const providers = ['openAI', ...Object.entries(OPTIONAL_PROVIDERS)
    .filter(([, key]) => hasKey(env[key])).map(([provider]) => provider)];
  return {
    providers,
    endpoints: ['openAI', 'agents', ...providers.slice(1)],
    searchProvider: hasKey(env.TAVILY_API_KEY) ? 'tavily' : 'keenable',
    imageModel,
  };
}

function buildConfig(input, env) {
  const plan = featurePlan(env);
  const config = structuredClone(input);
  const previous = config.modelSpecs?.list || [];
  const core = TEXT_MODELS.map((model, order) => {
    const existing = previous.find(spec => spec.preset?.endpoint === 'openAI' && spec.preset.model === model);
    return { ...existing, name: existing?.name || model, label: existing?.label || model, order,
      default: order === 0, preset: { ...existing?.preset, endpoint: 'openAI', model } };
  });
  const extra = previous.filter(spec => !core.some(item => item.name === spec.name) &&
    plan.endpoints.includes(spec.preset?.endpoint)).map(spec => ({ ...spec, default: false }));
  config.interface = { ...config.interface, modelSelect: true, fileSearch: false, runCode: false,
    webSearch: true, agents: { use: true, create: true, share: false, public: false } };
  config.modelSpecs = { ...config.modelSpecs, enforce: false, prioritize: true,
    addedEndpoints: ['agents', ...plan.providers.slice(1)], list: [...core, ...extra] };
  config.endpoints = { ...config.endpoints, agents: { ...config.endpoints?.agents,
    disableBuilder: false, allowedProviders: plan.providers, capabilities: ['tools', 'web_search'] } };
  // Built-in Web Search is separate from the structured image toolkit.
  config.includedTools = ['image_gen_oai'];
  config.webSearch = plan.searchProvider === 'tavily' ? {
    searchProvider: 'tavily', scraperProvider: 'tavily', rerankerType: 'none',
    tavilyApiKey: '${TAVILY_API_KEY}',
    tavilySearchOptions: { searchDepth: 'basic', maxResults: 5 },
    tavilyScraperOptions: { extractDepth: 'basic', format: 'markdown', timeout: 15000 },
  } : {
    searchProvider: 'keenable', scraperProvider: 'keenable', rerankerType: 'none',
    keenableSearchOptions: { attributionTitle: 'Xwork', maxResults: 5, timeout: 15000 },
    keenableScraperOptions: { attributionTitle: 'Xwork', timeout: 15000 },
  };
  const imageFiles = { disabled: false, fileLimit: 3, fileSizeLimit: 5, totalSizeLimit: 15,
    supportedMimeTypes: ['^image/(jpeg|png|webp)$'] };
  config.fileConfig = { ...config.fileConfig,
    endpoints: { ...config.fileConfig?.endpoints, agents: imageFiles },
    imageGeneration: { percentage: 100 } };
  return config;
}

function buildCompose(input) {
  const compose = structuredClone(input);
  const service = compose.services?.librechat;
  if (!service || !service.environment || Array.isArray(service.environment)) {
    throw new Error('Expected the existing LibreChat service with a mapping of environment variables.');
  }
  Object.assign(service.environment, ENVIRONMENT);
  return compose;
}

// Secrets travel only on stdin, never in command arguments or generated YAML.
// Frame: decimal byte count + LF + .env bytes + YAML bytes.
function readFrame(bytes) {
  const newline = bytes.indexOf(10);
  const prefix = bytes.subarray(0, newline).toString('utf8');
  if (newline < 1 || !/^\d+$/.test(prefix)) throw new Error('Invalid deployment input.');
  const length = Number(prefix), start = newline + 1;
  if (!Number.isSafeInteger(length) || length > 1024 * 1024 || bytes.length <= start + length) {
    throw new Error('Incomplete deployment input.');
  }
  return { environment: bytes.subarray(start, start + length).toString('utf8'),
    yaml: bytes.subarray(start + length).toString('utf8') };
}

module.exports = { TEXT_MODELS, ENVIRONMENT, hasKey, featurePlan, buildConfig, buildCompose, readFrame };

const mode = process.argv.find(value => /^xwork-features-(config|compose|endpoints|plan)$/.test(value));
if (mode) {
  try {
    const fs = require('fs'), yaml = require('js-yaml'), dotenv = require('dotenv');
    const frame = readFrame(fs.readFileSync(0));
    const env = dotenv.parse(frame.environment), plan = featurePlan(env);
    if (mode === 'xwork-features-endpoints') process.stdout.write(plan.endpoints.join(','));
    else if (mode === 'xwork-features-plan') process.stdout.write(JSON.stringify(plan));
    else if (mode === 'xwork-features-compose') process.stdout.write(yaml.dump(buildCompose(yaml.load(frame.yaml))));
    else {
      const config = buildConfig(yaml.load(frame.yaml), env);
      const { configSchema } = require('librechat-data-provider');
      const checked = configSchema.parse(config);
      if (!checked.endpoints?.agents?.capabilities?.includes('tools') ||
          checked.webSearch?.searchProvider !== plan.searchProvider ||
          checked.modelSpecs?.addedEndpoints?.[0] !== 'agents') {
        throw new Error('The installed LibreChat version does not support this feature configuration.');
      }
      process.stdout.write(yaml.dump(config));
    }
  } catch (error) {
    // Provider keys can occur in parser diagnostics, so print a fixed message.
    console.error('Chat feature configuration failed validation. No credentials were printed.');
    process.exitCode = 1;
  }
}
