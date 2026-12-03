import { browser, send } from '../assistant/api';
import { geminiOrigin, providers } from '../shared/ai-providers';
import { showMessage, t } from './locale';

export async function setupAI() {
  const form = document.getElementById('ai');
  const { provider, model, token } = form.elements;
  const status = document.getElementById('ai-status');
  const forget = document.getElementById('ai-forget');
  const check = document.getElementById('gemini-check');
  const diagnostics = document.getElementById('ai-diagnostics');
  let needsGeminiAccess;
  const { aiProvider } = await browser.storage.local.get('aiProvider');
  for (const name of Object.keys(providers)) provider.add(new Option(name, name));
  provider.value = aiProvider || 'Gemini';
  async function show() {
    const name = provider.value;
    const id = 'ai:' + name;
    check.hidden = diagnostics.hidden = true;
    const submit = form.querySelector('button');
    submit.disabled = true;
    token.value = '';
    model.value = providers[name];
    forget.hidden = true;
    const settings = (await browser.storage.local.get(id))[id];
    if (name !== provider.value) return;
    submit.disabled = false;
    token.required = !settings?.key;
    if (settings?.key) token.dataset.msgPlaceholder = 'keySaved';
    else delete token.dataset.msgPlaceholder;
    token.placeholder = settings?.key ? t('keySaved') : '';
    model.value = settings?.model || providers[name];
    forget.hidden = !settings?.key;
    if (name === 'Gemini' && settings?.key) {
      const hasAccess = await browser.permissions.contains({ origins: [geminiOrigin + '/*'] });
      if (name !== provider.value) return;
      needsGeminiAccess = !hasAccess;
      check.hidden = false;
    }
    const current = await browser.storage.local.get('aiProvider');
    if (name === provider.value) showMessage(status, current.aiProvider ? 'providerSelected' : 'aiNotConnected', current.aiProvider);
  }
  check.onclick = async () => {
    check.disabled = true;
    diagnostics.hidden = true;
    showMessage(status, 'checkingKeyModel');
    try {
      const granted = !needsGeminiAccess || await browser.permissions.request({ origins: [geminiOrigin + '/*'] });
      if (!granted) { showMessage(status, 'geminiAccessRequired'); return; }
      needsGeminiAccess = false;
      const result = await send('check-gemini');
      if (provider.value !== 'Gemini') return;
      showMessage(status, null, result.notice);
      diagnostics.querySelector('pre').textContent = result.diagnostic || '';
      diagnostics.hidden = !result.diagnostic;
    } catch (e) { if (provider.value === 'Gemini') showMessage(status, null, e.message); }
    finally { check.disabled = false; }
  };
  provider.onchange = show;
  form.onsubmit = async e => {
    e.preventDefault();
    const name = provider.value, id = 'ai:' + name;
    const key = token.value.trim() || (await browser.storage.local.get(id))[id]?.key;
    if (!key) { showMessage(status, 'enterApiKey'); return; }
    await browser.storage.local.set({ aiProvider: name, [id]: { key, model: model.value.trim() || providers[name] } });
    await show();
  };
  forget.onclick = async () => {
    const name = provider.value;
    const { aiProvider } = await browser.storage.local.get('aiProvider');
    await browser.storage.local.remove(aiProvider === name ? ['aiProvider', 'ai:' + name] : ['ai:' + name]);
    await show();
  };
  await show();
}
