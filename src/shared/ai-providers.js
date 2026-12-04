export const customProvider = 'Custom';

export const providers = {
  Gemini: { origin: 'https://generativelanguage.googleapis.com', models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-neon'] },
  OpenAI: { origin: 'https://api.openai.com', models: ['gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra'] },
  Claude: { origin: 'https://api.anthropic.com', models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'] },
  DeepSeek: { origin: 'https://api.deepseek.com', models: ['deepseek-flash', 'deepseek-v4-pro'] },
  [customProvider]: { models: [] }
};

export function customEndpoint(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return;
  let url;
  try { url = new URL(value); } catch { return; }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return;
  if (url.username || url.password || url.search || url.hash) return;
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions';
  return url.href;
}

export function hostPermission(address) {
  const { protocol, hostname } = new URL(address);
  return `${protocol}//${hostname}/*`;
}

export function normalizeAISettings(provider, settings, t) {
  if (typeof provider !== 'string' || !Object.hasOwn(providers, provider)) throw new Error(t('configureAi'));
  const custom = provider === customProvider;
  const endpoint = custom ? customEndpoint(settings?.endpoint) : undefined;
  if (custom && !endpoint) throw new Error(t('invalidAiEndpoint'));
  const key = typeof settings?.key === 'string' ? settings.key.trim() : '';
  if (!key && !custom) throw new Error(t('saveApiKey', provider));
  if (key && !/^[!-~]+$/.test(key)) throw new Error(t('invalidApiKeyCharacters', provider));
  const enteredModel = typeof settings?.model === 'string' ? settings.model.trim() : '';
  const model = provider === 'Gemini' ? enteredModel.replace(/^models\//, '') : enteredModel;
  const selectedModel = model || providers[provider].models[0];
  if (!selectedModel) throw new Error(t('enterAiModel'));
  return { key, model: selectedModel, ...(endpoint && { endpoint }) };
}
