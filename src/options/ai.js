import { browser, send } from '../assistant/api';
import { geminiOrigin, providers } from '../shared/ai-providers';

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
    token.placeholder = settings?.key ? 'Ключ сохранён' : '';
    model.value = settings?.model || providers[name];
    forget.hidden = !settings?.key;
    if (name === 'Gemini' && settings?.key) {
      const hasAccess = await browser.permissions.contains({ origins: [geminiOrigin + '/*'] });
      if (name !== provider.value) return;
      needsGeminiAccess = !hasAccess;
      check.hidden = false;
    }
    const current = await browser.storage.local.get('aiProvider');
    if (name === provider.value) status.textContent = current.aiProvider ? 'Выбран ' + current.aiProvider + '.' : 'ИИ ещё не подключён.';
  }
  check.onclick = async () => {
    check.disabled = true;
    diagnostics.hidden = true;
    status.textContent = 'Проверяем сохранённый ключ и модель…';
    try {
      const granted = !needsGeminiAccess || await browser.permissions.request({ origins: [geminiOrigin + '/*'] });
      if (!granted) throw new Error('Для проверки нужен доступ расширения к серверу Gemini.');
      needsGeminiAccess = false;
      const result = await send('check-gemini');
      if (provider.value !== 'Gemini') return;
      status.textContent = result.notice;
      diagnostics.querySelector('pre').textContent = result.diagnostic || '';
      diagnostics.hidden = !result.diagnostic;
    } catch (e) { if (provider.value === 'Gemini') status.textContent = e.message; }
    finally { check.disabled = false; }
  };
  provider.onchange = show;
  form.onsubmit = async e => {
    e.preventDefault();
    const name = provider.value, id = 'ai:' + name;
    const key = token.value.trim() || (await browser.storage.local.get(id))[id]?.key;
    if (!key) { status.textContent = 'Введите API-ключ.'; return; }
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
