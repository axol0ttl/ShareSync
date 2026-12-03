import { translator } from '../shared/i18n';

const dynamic = new Map();
let translate = translator();

export const t = (...args) => translate(...args);

export function showMessage(element, key, ...args) {
  if (key) dynamic.set(element, [key, ...args]);
  else dynamic.delete(element);
  element.textContent = key ? t(key, ...args) : args[0] || '';
}

export function localizeOptions(language) {
  translate = translator(language);
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll('[data-msg]')) element.textContent = t(element.dataset.msg);
  for (const element of document.querySelectorAll('[data-msg-placeholder]')) element.placeholder = t(element.dataset.msgPlaceholder);
  for (const element of document.querySelectorAll('[data-msg-label]')) element.setAttribute('aria-label', t(element.dataset.msgLabel));
  for (const [element, message] of dynamic) element.textContent = t(...message);
}
