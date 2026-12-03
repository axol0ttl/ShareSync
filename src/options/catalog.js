import { browser, polyUrl, sourceKey } from '../assistant/api';
import { showMessage, t } from './locale';

const catalogURL = 'https://polyvsp.ru/vibpredmet/';
const cacheKey = 'polyvspCatalog';
const week = 7 * 24 * 60 * 60 * 1000;
const normalize = value => value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
const isPolySubject = url => url.startsWith('https://polyvsp.ru/');

function coursesFrom(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const article = doc.querySelector('article.post-content');
  const links = article?.querySelectorAll('h2 a[href], h3 a[href], h4 a[href]') || [];
  const courses = new Map();
  for (const link of links) {
    let url;
    try { url = new URL(link.getAttribute('href'), catalogURL); } catch { continue; }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) continue;
    const title = link.textContent.replace(/\s+/g, ' ').trim();
    if (!title) continue;
    if (/^(www\.)?polyvsp\.ru$/i.test(url.host)) {
      url.protocol = 'https:';
      url.hostname = 'polyvsp.ru';
      url.pathname = url.pathname.replace(/\/?$/, '/');
      url.search = url.hash = '';
    }
    courses.set(url.href, title);
  }
  return [...courses].map(([url, title]) => ({ url, title }));
}

export async function setupCatalog(course) {
  const el = id => document.getElementById(id);
  const scope = el('course');
  if (course) {
    const option = new Option('', course);
    showMessage(option, 'currentCourse', course);
    scope.add(option, 0);
    scope.value = course;
  }
  let selected = new Set();
  let courses = [];
  let loadingScope = false;
  let saving = false;

  function render() {
    const filter = normalize(el('course-search').value);
    const items = new Map(courses.map(c => [c.url, c.title]));
    for (const url of selected) if (!items.has(url)) items.set(url, url);
    const matches = [...items].filter(([url, title]) => normalize(title + ' ' + url).includes(filter));
    const list = el('course-list');
    showMessage(list, null);
    for (const [url, title] of matches) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = url;
      box.checked = selected.has(url);
      box.onchange = () => {
        if (box.checked) selected.add(url);
        else selected.delete(url);
        showMessage(el('selected-count'), 'selectedSubjects', selected.size);
      };
      if (isPolySubject(url) || selected.has(url)) {
        label.append(box, title);
        list.append(label);
      } else {
        const link = document.createElement('a');
        link.className = 'external-subject';
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = title;
        list.append(link);
      }
    }
    if (!matches.length && (filter || items.size)) showMessage(list, 'noSubjects');
    showMessage(el('selected-count'), 'selectedSubjects', selected.size);
  }

  async function loadScope() {
    const key = sourceKey(scope.value);
    loadingScope = true;
    el('subjects').disabled = true;
    const stored = await browser.storage.local.get([key, sourceKey('')]);
    if (sourceKey(scope.value) !== key) return;
    selected = new Set(stored[key] || stored[sourceKey('')] || []);
    el('course-search').value = '';
    el('custom-url').value = '';
    showMessage(el('status'), null);
    loadingScope = false;
    el('subjects').disabled = false;
    render();
  }

  async function loadCatalog(force) {
    const refresh = el('reload-catalog');
    refresh.disabled = true;
    const note = el('catalog-status');
    showMessage(note, 'loadingCatalog');
    try {
      const cached = (await browser.storage.local.get(cacheKey))[cacheKey];
      if (cached?.courses?.length) { courses = cached.courses; render(); }
      if (force || cached?.schema !== 1 || !courses.length || Date.now() - cached.time >= week) {
        const response = await fetch(catalogURL, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error();
        const fresh = coursesFrom(await response.text());
        if (!fresh.length) throw new Error();
        courses = fresh;
        await browser.storage.local.set({ [cacheKey]: { courses, time: Date.now(), schema: 1 } });
      }
      showMessage(note, null);
    } catch {
      showMessage(note, courses.length ? 'cachedCatalog' : 'catalogUnavailable');
    } finally {
      refresh.disabled = false;
      render();
    }
  }

  scope.onchange = () => loadScope().catch(err => showMessage(el('status'), null, err.message));
  el('course-search').oninput = render;
  el('reload-catalog').onclick = () => loadCatalog(true);
  el('poly').onsubmit = async event => {
    event.preventDefault();
    if (loadingScope || saving) return;
    const key = sourceKey(scope.value);
    try {
      saving = true;
      scope.disabled = el('subjects').disabled = true;
      const custom = el('custom-url').value.trim();
      if (custom) selected.add(polyUrl(custom, t));
      await browser.storage.local.set({ [key]: [...selected] });
      el('custom-url').value = '';
      showMessage(el('status'), 'subjectsSaved');
      render();
    } catch (err) { showMessage(el('status'), null, err.message); }
    finally { saving = false; scope.disabled = el('subjects').disabled = false; }
  };
  await Promise.all([loadScope(), loadCatalog(false)]);
}
