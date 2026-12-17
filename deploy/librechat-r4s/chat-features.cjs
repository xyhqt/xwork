'use strict';

const TEXT_MODELS = ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.4', 'gpt-5.4-mini'];
const SYSTEM_AGENTS = TEXT_MODELS.map(model => ({
  id: `agent_xwork_chat_${model.replace(/[^a-z0-9]/g, '_')}`,
  name: model,
  provider: 'openAI', model, category: 'general',
  description: '日常聊天、联网搜索、图片生成与修改。',
  instructions: [
    '你是 Xwork 的通用 AI 助手。使用用户的语言自然交流，直接完成任务。',
    '普通问答、写作和讨论直接用文字回答；需要最新资料或用户要求查证时调用联网搜索，并引用来源。',
    '用户要求绘画、生成图片时调用图片生成工具；要求修改已上传或之前生成的图片时调用图片编辑工具。',
    '可以在同一段对话中连续完成文字讨论、生成图片、解释和改图，无需让用户切换助手。',
    '根据已有信息做合理判断，只在缺少必要信息时追问。工具失败时说明实际问题，不声称已经完成。',
    '仅使用实际提供的能力，不声称拥有 ChatGPT 网页版专有功能。',
  ].join('\n'),
  tools: ['image_gen_oai', 'web_search'],
}));
const OPTIONAL_PROVIDERS = { anthropic: 'ANTHROPIC_API_KEY', google: 'GOOGLE_KEY' };
const ENVIRONMENT = {
  ENDPOINTS: '${XWORK_CHAT_ENDPOINTS:-openAI}',
  IMAGE_GEN_OAI_API_KEY: '${IMAGE_GEN_OAI_API_KEY:-${OPENAI_API_KEY}}',
  IMAGE_GEN_OAI_MODEL: '${IMAGE_GEN_OAI_MODEL:-gpt-image-2.5-flare}',
  TAVILY_API_KEY: '${TAVILY_API_KEY:-}',
  ANTHROPIC_API_KEY: '${ANTHROPIC_API_KEY:-}',
  GOOGLE_KEY: '${GOOGLE_KEY:-}',
  TITLE_CONVO: 'true',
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
    const agent = SYSTEM_AGENTS[order];
    const existing = previous.find(spec => spec.name === model ||
      spec.preset?.endpoint === 'openAI' && spec.preset.model === model ||
      spec.preset?.agent_id === agent.id);
    return { ...existing, name: existing?.name || model, label: existing?.label || model, order,
      default: order === 0, description: agent.description,
      preset: { endpoint: 'agents', agent_id: agent.id } };
  });
  const extra = previous.filter(spec => !core.some(item => item.name === spec.name) &&
    plan.endpoints.includes(spec.preset?.endpoint)).map(spec => ({ ...spec, default: false }));
  config.interface = { ...config.interface, modelSelect: true, bookmarks: true, fileSearch: false, runCode: false,
    webSearch: true, agents: { use: true, create: true, share: false, public: false } };
  config.modelSpecs = { ...config.modelSpecs, enforce: false, prioritize: true,
    addedEndpoints: ['agents', ...plan.providers.slice(1)], list: [...core, ...extra] };
  config.endpoints = { ...config.endpoints,
    all: { ...config.endpoints?.all, titleConvo: true, titleEndpoint: 'openAI', titleModel: 'gpt-5.4-mini',
      titleMethod: 'completion',
      titlePrompt: '请为以下对话生成简短准确的标题，使用用户第一条消息的语言。中文标题最多12个汉字。只输出标题，不加解释或引号。\n\n{convo}\n\n标题：',
      titlePromptTemplate: '用户：{input}\n助手：{output}' },
    agents: { ...config.endpoints?.agents,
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
  const attachments = {
    "disabled": false,
    "fileLimit": 100,
    "fileSizeLimit": 50,
    "totalSizeLimit": 50,
    "supportedMimeTypes": [
        "^image/(jpeg|png|webp|gif|avif|heic|heif)$",
        "^video/(mp4|quicktime|webm|x-m4v)$",
        "^audio/(mpeg|mp4|aac|wav|x-wav|ogg|webm|flac|x-m4a)$",
        "^text/.*$",
        "^application/(octet-stream|pdf|json|xml|zip|x-zip-compressed|gzip|x-gzip|x-tar|x-7z-compressed|msword|vnd[.]ms-(excel|powerpoint)|vnd[.]openxmlformats-officedocument[.].+)$"
    ],
    "defaultLLMDeliveryPath": {
        "overrides": {
            "video/*": "provider",
            "audio/*": "none",
            "application/octet-stream": "none",
            "application/zip": "none",
            "application/x-zip-compressed": "none",
            "application/gzip": "none",
            "application/x-gzip": "none",
            "application/x-tar": "none",
            "application/x-7z-compressed": "none"
        }
    }
};
  config.fileConfig = { ...config.fileConfig, serverFileSizeLimit: 51,
    endpoints: { ...config.fileConfig?.endpoints, agents: attachments, openAI: attachments },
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

module.exports = { TEXT_MODELS, SYSTEM_AGENTS, ENVIRONMENT, hasKey, featurePlan, buildConfig, buildCompose, readFrame };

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
