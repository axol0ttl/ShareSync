import { setupAI } from './ai';
import { browser, send } from '../assistant/api';
import { courseKey } from '../assistant/openedu';

import { setupCatalog } from './catalog';
import { setupUpdates } from './updates';
import { getLanguage, languageKey, normalizeLanguage } from '../shared/i18n';
import { localizeOptions, showMessage } from './locale';

const el = id => document.getElementById(id);
const say = (...message) => showMessage(el('status'), ...message);
function connection(connected) {
  showMessage(el('connection'), connected ? 'skipConnected' : 'skipRequiresKey');
  el('login').hidden = connected;
  el('disconnect').hidden = !connected;
}
async function init() {
  const selector = el('language');
  let language = await getLanguage();
  function applyLanguage(value) {
    language = normalizeLanguage(value);
    selector.value = language;
    localizeOptions(language);
  }
  applyLanguage(language);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[languageKey]) applyLanguage(changes[languageKey].newValue);
  });
  selector.disabled = false;
  selector.onchange = async () => {
    selector.disabled = true;
    try {
      const selected = normalizeLanguage(selector.value);
      await browser.storage.local.set({ [languageKey]: selected });
      applyLanguage(selected);
    } catch (error) {
      selector.value = language;
      say(null, error.message);
    } finally { selector.disabled = false; }
  };
  showMessage(el('connection'), 'checkingConnection');
  const { name, version } = browser.runtime.getManifest();
  el('version').textContent = name + ' ' + version;
  setupUpdates().catch(() => {});
  await setupAI();
  const s = await browser.storage.local.get(['preference', 'skipKey']);
  el('preference').value = s.preference || '';
  connection(!!s.skipKey);
  const params = new URLSearchParams(location.search);
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  await setupCatalog(params.get('course') || courseKey(active?.url) || '');
}
el('login').onsubmit = async e => {
  e.preventDefault();
  const b = e.submitter;
  b.disabled = true;
  try {
    await send('login', { key: el('key').value.trim() });
    el('key').value = '';
    connection(true);
    say('skipConnectedNotice');
  } catch (err) { say(null, err.message); }
  finally { b.disabled = false; }
};
el('disconnect').onclick = async () => {
  await browser.storage.local.remove('skipKey');
  connection(false);
  say('skipRemoved');
};
el('preference').onchange = async () => {
  await browser.storage.local.set({ preference: el('preference').value });
  say('preferenceSaved');
};
init().catch(err => say(null, err.message));
