import { askAI, checkAI } from './ai';
import { browser, polyUrl } from '../assistant/api';
import { getLanguage, translator } from '../shared/i18n';
import { checkUpdates } from './updates';

const api = 'https://api.skipedu.xyz';
const isOpen = url => /^https:\/\/(?:[\w-]+\.)*openedu\.ru(?:\/|$)/i.test(url || '');
const isQuestionPage = url => url && (isOpen(url) || new URL(url).pathname.endsWith('/mod/quiz/attempt.php'));
const toFrame = (tab, frameId, payload) => browser.tabs.sendMessage(tab, { channel: 'syncshare-frame', ...payload }, { frameId });
const optionsUrl = browser.runtime.getURL('options.html');

async function skipPost(path, key, device, payload) {
  const response = await fetch(api + path, {
    method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': device, 'X-Ext-Version': browser.runtime.getManifest().version },
    body: JSON.stringify({ ...payload, key })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('SkipEdu · ' + (data.error || 'HTTP ' + response.status));
  return data;
}

async function handle(m, sender) {
  if (m.op === 'check-update') {
    if (sender.url?.split(/[?#]/)[0] === optionsUrl) return checkUpdates(m.force === true);
    if (sender.tab?.id != null && sender.frameId === 0 && isQuestionPage(sender.url)) return checkUpdates();
  }
  const language = await getLanguage();
  const t = translator(language);
  const tab = sender.tab?.id;
  if (m.op === 'check-ai') {
    if (sender.url?.split(/[?#]/)[0] !== optionsUrl) throw new Error(t('openSettings'));
    return checkAI(m.provider, m.settings, t);
  }
  if (m.op === 'login') {
    if (sender.url?.split('?')[0] !== optionsUrl) throw new Error(t('openSettings'));
    const { device = crypto.randomUUID() } = await browser.storage.local.get('device');
    await browser.storage.local.set({ device });
    const data = await skipPost('/api/validate-key', m.key, device, { deviceId: device });
    if (!data.valid) throw new Error(t('skipKeyRejected'));
    await browser.storage.local.set({ skipKey: m.key });
    return true;
  }
  if (tab == null) throw new Error(t('tabUnavailable'));
  switch (m.op) {
    case 'ai':
      if (!isQuestionPage(sender.url)) throw new Error(t('openQuestionPage'));
      return askAI(m.question, t);
    case 'settings':
      await browser.tabs.create({ url: optionsUrl + '?course=' + encodeURIComponent(m.course || '') });
      return true;
    case 'poly': {
      const response = await fetch(polyUrl(m.url, t), { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('PolyVSP · HTTP ' + response.status);
      return response.text();
    }
    case 'solution': {
      const page = new URL(sender.url);
      if (!page.pathname.endsWith('/mod/quiz/attempt.php')) throw new Error(t('openMoodleAttempt'));
      const url = new URL('https://syncshare.ru/api/v2/quiz/solution');
      url.searchParams.set('host', page.host);
      url.searchParams.set('client', browser.runtime.getManifest().version);
      for (const key of ['courseId', 'quizId', 'attemptId', 'moodleId', 'questionType', 'questionIdentity', 'questionId']) {
        if (m.query[key] != null) url.searchParams.set(key, m.query[key]);
      }
      const response = await fetch(url.href, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(t('serviceHttpError', response.status));
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error(t('invalidServiceResponse'));
      return data;
    }
    case 'search': {
      const { skipKey, device } = await browser.storage.local.get(['skipKey', 'device']);
      if (!skipKey) return { results: [], unconfigured: true };
      const open = isOpen(sender.url);
      const results = [];
      for (let offset = 0; offset < m.items.length; offset += 50) {
        const items = m.items.slice(offset, offset + 50);
        const payload = open ? {
          questions: items.map(i => i.q), choices: items.map(i => i.choices.slice(0, 12).map(c => c.slice(0, 300))),
          course: m.course ? 'course-v1:' + m.course : '',
          qmeta: items.map(i => ({ full: i.full?.slice(0,4000) || '', type: ['radio','checkbox'].includes(i.kind) ? 'choice' : i.kind, multi: i.kind === 'checkbox' }))
        } : { host: new URL(sender.url).host, attempt: new URL(sender.url).searchParams.get('attempt') || '', items, phone: false };
        const data = await skipPost(open ? '/api/kb/search-batch' : '/api/moodle/search', skipKey, device, payload);
        for (const r of data.results || []) {
          if (Number.isInteger(r.index) && r.index >= 0 && r.index < items.length) results[offset + r.index] = r;
        }
      }
      return { results };
    }
    case 'scan': {
      if (sender.frameId !== 0) throw new Error(t('openOnCoursePage'));
      const frames = isOpen(sender.url) ? await browser.webNavigation.getAllFrames({ tabId: tab }) : [{ frameId: 0 }];
      const reports = await Promise.all(frames.filter(f => f.frameId === 0 || isOpen(f.url)).map(async f => {
        try {
          const report = await toFrame(tab, f.frameId, { op: 'scan', course: m.course, refresh: m.refresh, ai: m.ai, language });
          return report && { ...report, frameId: f.frameId };
        } catch { return null; } // A frame can navigate while its answers are loading.
      }));
      return reports.filter(Boolean);
    }
    case 'apply':
      if (sender.frameId !== 0) throw new Error(t('openOnCoursePage'));
      return toFrame(tab, m.frameId, { op: 'apply', token: m.token, choices: m.choices, onlyEmpty: m.onlyEmpty });
    case 'changed':
      return toFrame(tab, 0, { op: 'changed' });
    default: throw new Error(t('unknownCommand'));
  }
}

browser.runtime.onMessage.addListener((m, sender) => {
  if (m?.channel === 'syncshare') return handle(m, sender).then(value => ({ value }), e => ({ error: e.message }));
});
