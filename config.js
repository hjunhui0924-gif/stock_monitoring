const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

function asOptionalNumber(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function isLikelyValidUrl(value) {
  if (!value) {
    return false;
  }
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol);
  } catch {
    return false;
  }
}

function loadConfig() {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }

  const warnings = [];

  const preferredBaseUrl = process.env.LLM_BASE_URL;
  const preferredApiKey = process.env.LLM_API_KEY;
  const preferredModel = process.env.LLM_MODEL;

  const dashscopeBaseUrl = process.env.DASHSCOPE_BASE_URL;
  const dashscopeApiKey = process.env.DASHSCOPE_API_KEY;
  const deepseekBaseUrl = process.env.DEEPSEEK_BASE_URL;
  const deepseekApiKey = process.env.DEEPSEEK_API_KEY;

  let llmBaseUrl = preferredBaseUrl;
  let llmApiKey = preferredApiKey;
  let llmModel = preferredModel || 'qwen-max';
  let llmProvider = 'custom';

  if (!llmApiKey || !llmBaseUrl) {
    if (dashscopeApiKey && dashscopeBaseUrl) {
      llmBaseUrl = dashscopeBaseUrl;
      llmApiKey = dashscopeApiKey;
      llmModel = preferredModel || 'qwen-max';
      llmProvider = 'dashscope';
    } else if (deepseekApiKey && deepseekBaseUrl) {
      llmBaseUrl = deepseekBaseUrl;
      llmApiKey = deepseekApiKey;
      llmModel = preferredModel || 'deepseek-chat';
      llmProvider = 'deepseek';
    }
  }

  if (deepseekBaseUrl && deepseekBaseUrl.includes('deekseek')) {
    warnings.push('DEEPSEEK_BASE_URL may contain a typo. The official hostname is usually api.deepseek.com.');
  }

  if (llmBaseUrl && !isLikelyValidUrl(llmBaseUrl)) {
    warnings.push('The configured model Base URL is invalid, so AI features may be unavailable.');
  }

  const marketWsUrl = process.env.ALLTICK_WS_URL || 'wss://quote.alltick.co/quote-stock-b-ws-api';
  const marketToken = process.env.ALLTICK_TOKEN || '';
  if (!marketToken) {
    warnings.push('ALLTICK_TOKEN is not configured. Real-time market data will fall back to snapshots and local data.');
  }

  return {
    warnings,
    llm: {
      provider: llmProvider,
      apiKey: llmApiKey,
      baseUrl: llmBaseUrl,
      model: llmModel,
      temperature: asOptionalNumber(process.env.LLM_TEMPERATURE) ?? 0.3,
      maxTokens: asOptionalNumber(process.env.LLM_MAX_TOKENS) ?? 1800,
      enabled: Boolean(llmApiKey && llmBaseUrl)
    },
    llmSummary: {
      provider: llmProvider,
      model: llmModel,
      enabled: Boolean(llmApiKey && llmBaseUrl)
    },
    market: {
      provider: 'alltick',
      wsUrl: marketWsUrl,
      token: marketToken,
      reconnectIntervalMs: asOptionalNumber(process.env.ALLTICK_RECONNECT_MS) ?? 5000,
      heartbeatIntervalMs: asOptionalNumber(process.env.ALLTICK_HEARTBEAT_MS) ?? 10000,
      enabled: Boolean(marketToken)
    },
    news: {
      provider: process.env.NEWS_PROVIDER || 'tavily',
      tavilyApiKey: process.env.TAVILY_API_KEY || '',
      enabled: Boolean(process.env.TAVILY_API_KEY)
    },
    python: {
      host: process.env.PYTHON_SERVICE_HOST || '127.0.0.1',
      port: asOptionalNumber(process.env.PYTHON_SERVICE_PORT) ?? 8765,
      autoStart: process.env.PYTHON_SERVICE_AUTOSTART !== '0',
      timeoutMs: asOptionalNumber(process.env.PYTHON_SERVICE_TIMEOUT_MS) ?? 120000,
      entryFile: path.join(__dirname, 'python_service', 'app.py')
    }
  };
}

module.exports = {
  loadConfig
};
