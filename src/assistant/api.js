import browser from 'webextension-polyfill';
import { getLanguage, translator } from '../shared/i18n';
export { browser };
export const send = (op, data = {}) => browser.runtime.sendMessage({ channel: 'syncshare', op, ...data })
  .then(async r => {
    if (r?.error) throw new Error(r.error);
    if (!r) throw new Error(translator(await getLanguage())('extensionUnavailable'));
    return r.value;
  });
export const sourceKey = course => 'poly:' + (course || '*');
export function polyUrl(raw, t) {
  let url;
  try { url = new URL(raw); }
  catch { throw new Error(t('invalidPolyUrl')); }
  if (url.protocol !== 'https:' || url.hostname !== 'polyvsp.ru' || url.port || url.username || url.password)
    throw new Error(t('invalidPolyUrl'));
  return url.origin + url.pathname;
}
