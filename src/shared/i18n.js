import browser from 'webextension-polyfill';
import en from '../_locales/en/messages.json';
import ru from '../_locales/ru/messages.json';

export const languageKey = 'language';
export const normalizeLanguage = value => value === 'en' ? 'en' : 'ru';

export async function getLanguage() {
  return normalizeLanguage((await browser.storage.local.get(languageKey))[languageKey]);
}

export function translator(language) {
  const messages = language === 'en' ? en : ru;
  return (key, ...args) => (messages[key]?.message ?? ru[key]?.message ?? key)
    .replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index) - 1] ?? ''));
}
