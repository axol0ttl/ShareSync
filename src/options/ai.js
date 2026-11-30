import { browser } from '../assistant/api';
import { providers } from '../shared/ai-providers';

export async function setupAI() {
  const form = document.getElementById('ai');
  const { provider, model, token } = form.elements;
  const status = document.getElementById('ai-status');
  const forget = document.getElementById('ai-forget');
  const { aiProvider } = await browser.storage.local.get('aiProvider');
  for (const name of Object.keys(providers)) provider.add(new Option(name, name));
  provider.value = aiProvider || 'Gemini';
  async function show() {
    const name = provider.value;
    const id = 'ai:' + name;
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
    const current = await browser.storage.local.get('aiProvider');
    if (name === provider.value) status.textContent = current.aiProvider ? 'Выбран ' + current.aiProvider + '.' : 'ИИ ещё не подключён.';
  }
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
