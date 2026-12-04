import { browser, send } from './api';
import { courseKey } from './openedu';
import markUrl from '../icons/icon@48.png';
import css from '../styles/assistant.css';
import { languageKey, normalizeLanguage, translator } from '../shared/i18n';
import { updateStateKey } from '../shared/updates';

function element(tag, text, cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(text, fn, cls) {
  const b = element('button', text, cls);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
export const hasBoth = entry => ['PolyVSP', 'SkipEdu'].every(src => entry.answers.some(a => a.source === src));
export function preferred(entry, preference) {
  if (!preference && hasBoth(entry)) return -1;
  const eligible = entry.answers.map((a, i) => ({ ...a, i })).filter(a => !a.manual);
  return (eligible.find(a => a.source === preference) || eligible[0])?.i ?? -1;
}

export function panel() {
  const openEdu = /(^|\.)openedu\.ru$/.test(location.hostname);
  const host = element('div');
  host.setAttribute('data-syncshare', '');
  const root = host.attachShadow({ mode: 'closed' });
  root.append(element('style', css));
  document.body.append(host);
  const panel = element('section');
  panel.hidden = true;
  const manifest = browser.runtime.getManifest();
  const launcher = button(manifest.name, () => {
    toggle(panel.hidden);
    if (!panel.hidden) refresh(false);
  }, 'launcher');
  const mark = element('img', '', 'mark');
  mark.src = markUrl;
  mark.alt = '';
  launcher.prepend(mark);
  function toggle(show) {
    panel.hidden = !show;
    launcher.setAttribute('aria-expanded', String(show));
  }
  toggle(false);
  root.append(panel, launcher);

  const head = element('header');
  const title = element('div');
  const heading = element('h2');
  title.append(element('small', openEdu ? 'OpenEdu' : 'Moodle'), heading);
  const close = button('×', () => { toggle(false); launcher.focus(); }, 'icon');
  head.append(title, close);
  const status = element('p', '', 'status');
  status.setAttribute('role','status');
  const prompt = element('div', '', 'prompt');
  const list = element('div', '', 'list');
  const notices = element('div', '', 'notes');
  const diagnostics = element('details', '', 'diagnostics');
  const diagnosticHeading = element('summary');
  const log = element('pre');
  diagnostics.append(diagnosticHeading, log);
  diagnostics.hidden = true;
  const foot = element('footer');
  const fill = button('', () => fillPage(), 'primary');
  const reload = button('', () => refresh(true), 'link');
  const openSettings = () => send('settings', { course: currentCourse() }).catch(fail);
  const settings = button('', openSettings, 'link');
  const ai = button('', () => refresh(false, true), 'ai');
  const version = element('small', manifest.name + ' ' + manifest.version, 'version');
  const update = button('', openSettings, 'link');
  update.hidden = true;
  foot.append(fill, ai, reload, settings, update, version);
  panel.append(head, status, prompt, list, notices, diagnostics, foot);

  let reports = [], preference, ready = false, busy = false, pending = false, forceNext = false;
  let asked = false, fillAfterChoice = false;
  let language, latestVersion, t = translator();
  function showUpdate() {
    update.hidden = !latestVersion;
    if (latestVersion) update.textContent = t('updateAvailable', latestVersion);
  }
  function displayUpdate(state) {
    latestVersion = state?.release?.version;
    showUpdate();
  }
  function localize(value) {
    language = normalizeLanguage(value);
    t = translator(language);
    host.lang = language;
    panel.setAttribute('aria-label', t('panelLabel'));
    close.setAttribute('aria-label', t('collapsePanel'));
    heading.textContent = t('answers');
    diagnosticHeading.textContent = t('aiErrorDetails');
    fill.textContent = t('fillBlanks');
    reload.textContent = t('refresh');
    settings.textContent = t('settings');
    ai.textContent = t('askAi');
    showUpdate();
  }
  const currentCourse = () => courseKey(location.href) || reports.find(r => r.course)?.course || '';
  const entries = () => reports.flatMap(r => r.entries.map((e, index) => ({ ...e, index, report: r })));
  const conflict = () => !preference && entries().some(hasBoth);
  const fail = e => { status.textContent = e.message || t('answersUnavailable'); };
  function draw() {
    const rows = entries();
    const found = rows.filter(r => r.answers.length);
    const opened = new Set([...list.querySelectorAll('details[open]')].map(d => d.dataset.key));
    list.replaceChildren();
    prompt.replaceChildren();
    prompt.hidden = !conflict();
    if (!prompt.hidden) {
      if (!asked) { toggle(true); asked = true; }
      prompt.append(element('strong', t('chooseSource')), element('p', t('sourceChoiceExplanation')));
      for (const source of ['PolyVSP', 'SkipEdu']) prompt.append(button(source, async () => {
        await browser.storage.local.set({ preference: source });
        preference = source;
        draw();
        if (fillAfterChoice) { fillAfterChoice = false; await fillPage(); }
      }));
    }
    for (const row of found) {
      const selected = preferred(row, preference);
      const first = selected >= 0 ? selected : 0;
      const detail = element('details');
      detail.dataset.key = JSON.stringify([row.report.frameId, row.index, row.title]);
      detail.open = opened.has(detail.dataset.key);
      const summary = element('summary');
      const caption = row.title.replaceAll('{{sub}}', '___');
      summary.append(element('span', row.caption ? row.caption + ' · ' + caption : caption, 'question'),
        element('b', row.answers[first].label), element('small', row.answers[first].source + (row.filled ? ' · ' + t('filled') : '')));
      detail.append(summary);
      for (const [i, a] of row.answers.entries()) {
        const pick = button('', () => apply([{ row, answer: i }], false), 'option');
        pick.disabled = !!a.displayOnly;
        const label = [a.source];
        if (a.percent != null) label.push(a.percent + '%');
        if (a.displayOnly || a.manual) label.push(t(a.displayOnly ? 'referenceOnly' : 'verifyAnswer'));
        pick.append(element('small', label.join(' · ')), element('span', a.label));
        detail.append(pick);
      }
      list.append(detail);
    }
    log.textContent = reports.flatMap(r => r.diagnostics || []).join('\n\n');
    diagnostics.hidden = !log.textContent;
    notices.replaceChildren(...[...new Set(reports.flatMap(r => r.notices))].map(n => element('p', n)));
    status.textContent = rows.length ? t('answerCount', found.length, rows.length) : t('noSupportedFields');
    fill.disabled = busy || !found.some(r => !r.filled && (preferred(r, preference) >= 0 || hasBoth(r)));
    reload.disabled = busy;
    ai.disabled = busy || !rows.some(r => !r.filled);
  }
  async function refresh(force = false, askAI = false) {
    if (!ready) return;
    if (busy) { pending = true; forceNext ||= force; return; }
    const requestedLanguage = language;
    busy = true;
    ai.disabled = fill.disabled = reload.disabled = true;
    status.textContent = t(askAI ? 'solvingWithAi' : 'lookingForAnswers');
    let error;
    try {
      reports = await send('scan', { course: courseKey(location.href), refresh: force, ai: askAI });
    } catch (e) { reports = []; error = e; }
    finally { busy = false; }
    if (requestedLanguage === language) {
      draw();
      if (error) fail(error);
    }
    if (pending) {
      const force = forceNext;
      pending = forceNext = false;
      await refresh(force);
    }
  }
  async function apply(work, onlyEmpty) {
    if (busy) return;
    busy = true;
    ai.disabled = fill.disabled = reload.disabled = true;
    let count = 0, stale = false;
    let error;
    try {
      for (const r of reports) {
        const choices = work.filter(w => w.row.report === r).map(w => ({ index: w.row.index, answer: w.answer }));
        if (!choices.length) continue;
        const res = await send('apply', { frameId: r.frameId, token: r.token, choices, onlyEmpty });
        if (!res) { stale = true; continue; }
        count += res.count;
        stale ||= res.stale;
      }
    } catch (e) { error = e; }
    finally { busy = false; }
    await refresh();
    if (error) fail(error);
    else status.textContent = t('filledCount', count) + (stale ? ' ' + t('staleAnswers') : '');
  }
  function fillPage() {
    if (conflict()) { fillAfterChoice = true; toggle(true); prompt.querySelector('button')?.focus(); return; }
    const work = entries().filter(r => !r.filled).map(row => ({ row, answer: preferred(row, preference) })).filter(w => w.answer >= 0);
    return apply(work, true);
  }
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[updateStateKey]) displayUpdate(changes[updateStateKey].newValue);
    if (changes[languageKey]) localize(changes[languageKey].newValue);
    if (changes.preference) { preference = changes.preference.newValue; asked = false; draw(); }
    const sourcesChanged = changes.skipKey || Object.keys(changes).some(k => k.startsWith('poly:'));
    if (changes[languageKey] || sourcesChanged) refresh(!!sourcesChanged);
  });
  root.addEventListener('click', () => {
    send('check-update').then(displayUpdate).catch(() => {});
  }, { once: true });
  root.addEventListener('keydown', e => { if (e.key === 'Escape') { toggle(false); launcher.focus(); } });
  browser.storage.local.get(['preference', languageKey]).then(s => {
    if (!language) localize(s[languageKey]);
    preference = s.preference;
    ready = true;
    refresh();
  });
  return () => refresh();
}
