const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

test('selecting subjects preserves legacy URLs and binds them to the current OpenEdu course', async () => {
  const dom = new JSDOM(fs.readFileSync('dist/options.html', 'utf8'), {
    url: 'https://extension.test/options.html?course=A%2BB%2BC', runScripts: 'outside-only'
  });
  const w = dom.window;
  const storage = { 'poly:A+B+C': ['https://polyvsp.ru/legacy/'], 'poly:*': ['https://polyvsp.ru/default/'] };
  const byId = id => w.document.getElementById(id);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const storageListeners = [];
  let offline = false, grants = 0;
  w.fetch = async url => {
    assert.equal(url, 'https://polyvsp.ru/vibpredmet/');
    if (offline) throw new Error('offline');
    return { ok: true, text: async () => '<h2><a href="https://openedu.ru/">Navigation</a></h2><article class="post-content"><h2><a href="/eco/">Экология</a></h2><h2><a href="/math/">Математика</a></h2><h2><a href="https://vk.com/topic-123">Информатика</a></h2><h2><a href="javascript:void(0)">Invalid</a></h2></article>' };
  };
  w.browser = Object.assign(new w.Object(), {
    runtime: { getManifest: () => ({ version:'1.1.1' }), sendMessage: async m => {
      if (m.op === 'check-update') return { value: { status: 'current' } };
      assert.equal(m.op, 'check-gemini');
      return {value:{notice:'Gemini · Ключ принят',diagnostic:''}};
    } },
    permissions: { contains: async () => false, request: async ({origins}) => {
      assert.deepEqual(Array.from(origins),['https://generativelanguage.googleapis.com/*']);
      grants++; return true;
    } },
    tabs: { query: async () => [] },
    storage: { local: {
      get: async keys => Object.fromEntries([].concat(keys).map(k => [k, storage[k]])),
      set: async values => {
        Object.assign(storage, values);
        const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
        for (const listener of storageListeners) listener(changes, 'local');
      },
      remove: async keys => [].concat(keys).forEach(k => delete storage[k])
    }, onChanged: { addListener: listener => storageListeners.push(listener) } }
  });
  try {
    w.eval(fs.readFileSync('dist/src/options.js','utf8'));
    await tick();
    assert.equal(byId('version').textContent, 'SyncShare 1.1.1');
    byId('ai-key').value = 'demo-google';
    byId('ai').dispatchEvent(new w.Event('submit', {cancelable:true}));
    await tick();
    assert.equal(storage.aiProvider,'Gemini');
    assert.equal(byId('ai-key').value,'');
    assert.equal(byId('gemini-check').hidden,false);
    byId('gemini-check').click();
    await tick();
    assert.equal(grants,1);
    assert.match(byId('ai-status').textContent,/Ключ принят/);
    byId('ai-provider').value = 'Claude';
    byId('ai-provider').dispatchEvent(new w.Event('change'));
    await tick();
    byId('ai-key').value = 'demo-anthropic';
    byId('ai').dispatchEvent(new w.Event('submit', {cancelable:true}));
    await tick();
    assert.equal(storage.aiProvider,'Claude');
    byId('ai-forget').click();
    await tick();
    assert.equal(storage['ai:Claude'],undefined);
    assert.equal(storage.aiProvider,undefined);
    assert.equal(storage['ai:Gemini'].key,'demo-google');
    assert.equal(byId('course').value, 'A+B+C');
    assert.equal(byId('course-list').querySelectorAll('input').length, 3);
    assert.equal(byId('course-list').querySelector('a').href, 'https://vk.com/topic-123');
    assert.equal(byId('course-list').querySelectorAll('a').length, 1);
    assert.equal(storage.polyvspCatalog.courses.length, 3);
    byId('course-search').value = 'ЭКОЛ';
    byId('course-search').dispatchEvent(new w.Event('input'));
    const options = byId('course-list').querySelectorAll('input');
    assert.equal(options.length, 1);
    options[0].click();
    byId('poly').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await tick();
    assert.deepEqual(Array.from(storage['poly:A+B+C']), ['https://polyvsp.ru/legacy/', 'https://polyvsp.ru/eco/']);
    assert.deepEqual(storage['poly:*'], ['https://polyvsp.ru/default/']);
    offline = true;
    byId('reload-catalog').click();
    await tick();
    assert.match(byId('catalog-status').textContent, /сохранённый список/);
    assert.equal(byId('course-list').querySelector('input').checked, true);

    const language = byId('language');
    assert.equal(language.closest('header'), w.document.querySelector('header'));
    assert.equal(language.value, 'ru');
    byId('ai-model').value = 'unsaved-model';
    language.value = 'en';
    language.dispatchEvent(new w.Event('change'));
    await tick();
    assert.equal(storage.language, 'en');
    assert.equal(w.document.documentElement.lang, 'en');
    assert.equal(w.document.title, 'Answer sources · SyncShare');
    assert.equal(byId('catalog-status').textContent, 'The catalog is unavailable. Showing the saved list.');
    assert.equal(byId('course-search').getAttribute('aria-label'), 'Search subjects');
    assert.equal(byId('course-list').querySelector('input').checked, true);
    assert.equal(byId('ai-model').value, 'unsaved-model');

    language.value = 'ru';
    language.dispatchEvent(new w.Event('change'));
    await tick();
    assert.equal(storage.language, 'ru');
    assert.equal(w.document.title, 'Источники ответов · SyncShare');
  } finally { w.close(); }
});
