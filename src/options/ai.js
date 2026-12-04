import { browser, send } from '../assistant/api';
import { customEndpoint, customProvider, hostPermission, normalizeAISettings, providers } from '../shared/ai-providers';
import { showMessage, t } from './locale';

export async function setupAI() {
  const el = id => document.getElementById(id);
  const form = el('ai');
  const { provider, model, preset, token, endpoint } = form.elements;
  const status = el('ai-status');
  const save = el('ai-save');
  const forget = el('ai-forget');
  const check = el('ai-check');
  const diagnostics = el('ai-diagnostics');
  let saved, view = 0;

  const { aiProvider } = await browser.storage.local.get('aiProvider');
  for (const name of Object.keys(providers)) {
    const option = new Option(name, name);
    if (name === customProvider) {
      option.dataset.msg = 'customAiProvider';
      option.textContent = t('customAiProvider');
    } else if (name === 'OpenAI') option.textContent = 'OpenAI (ChatGPT)';
    provider.add(option);
  }
  provider.value = Object.hasOwn(providers, aiProvider) ? aiProvider : 'Gemini';

  function savedKey() {
    if (provider.value !== customProvider || customEndpoint(endpoint.value) === saved?.endpoint) return saved?.key;
  }
  function showKey() {
    const hasKey = !!savedKey();
    token.required = provider.value !== customProvider && !hasKey;
    if (hasKey) token.dataset.msgPlaceholder = 'keySaved';
    else delete token.dataset.msgPlaceholder;
    token.placeholder = hasKey ? t('keySaved') : '';
  }
  function showPreset() {
    const value = model.value.trim();
    preset.value = providers[provider.value].models.includes(value) ? value : '';
  }
  async function show() {
    const current = ++view;
    const name = provider.value, id = 'ai:' + name;
    const isCustom = name === customProvider;
    save.disabled = check.disabled = forget.disabled = true;
    forget.hidden = diagnostics.hidden = true;
    el('ai-custom').hidden = !isCustom;
    el('ai-presets').hidden = isCustom;
    token.value = '';
    endpoint.disabled = !isCustom;
    endpoint.required = model.required = isCustom;
    saved = undefined;
    showKey();

    const settings = await browser.storage.local.get([id, 'aiProvider']);
    if (current !== view) return;
    saved = settings[id];
    endpoint.value = saved?.endpoint || '';
    const choices = providers[name].models;
    preset.replaceChildren(preset.options[0], ...choices.map(value => new Option(value, value)));
    model.value = saved?.model || choices[0] || '';
    showPreset();
    showKey();
    forget.hidden = !saved;
    save.disabled = check.disabled = forget.disabled = false;
    const selected = settings.aiProvider;
    showMessage(status, selected === customProvider ? 'customAiSelected' : selected ? 'providerSelected' : 'aiNotConnected', selected);
  }

  async function run(checkOnly) {
    const current = view;
    const name = provider.value;
    save.disabled = check.disabled = forget.disabled = true;
    diagnostics.hidden = true;
    try {
      const settings = normalizeAISettings(name, { key: token.value.trim() || savedKey(), model: model.value, endpoint: endpoint.value }, t);
      if (checkOnly) showMessage(status, 'checkingKeyModel');
      if (checkOnly || settings.endpoint) {
        const address = settings.endpoint || providers[name].origin;
        const granted = await browser.permissions.request({ origins: [hostPermission(address)] });
        if (current !== view) return;
        if (!granted) { showMessage(status, 'aiAccessRequired'); return; }
      }
      if (!checkOnly) {
        await browser.storage.local.set({ aiProvider: name, ['ai:' + name]: settings });
        if (current === view) await show();
        return;
      }
      const result = await send('check-ai', { provider: name, settings });
      if (current !== view) return;
      showMessage(status, null, result.notice);
      diagnostics.querySelector('pre').textContent = result.diagnostic || '';
      diagnostics.hidden = !result.diagnostic;
    } catch (e) {
      if (current === view) showMessage(status, null, e.message);
    } finally {
      if (current === view) save.disabled = check.disabled = forget.disabled = false;
    }
  }

  provider.onchange = show;
  endpoint.oninput = showKey;
  model.oninput = showPreset;
  preset.onchange = () => { if (preset.value) model.value = preset.value; };
  check.onclick = () => run(true);
  form.onsubmit = e => { e.preventDefault(); return run(false); };
  forget.onclick = async () => {
    const current = view;
    const name = provider.value;
    const { aiProvider } = await browser.storage.local.get('aiProvider');
    if (current !== view) return;
    await browser.storage.local.remove(aiProvider === name ? ['aiProvider', 'ai:' + name] : ['ai:' + name]);
    if (current === view) await show();
  };
  await show();
}
