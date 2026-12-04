const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash, webcrypto } = require('node:crypto');
const { JSDOM } = require('jsdom');
const { zipSync, strToU8 } = require('fflate');

const origin = 'chrome-extension://test/';
const github = 'https://github.com/axol0ttl/ShareSync/releases/download/';
const manifest = { name: 'ShareSync', version: '1.1.1', manifest_version: 3, background: { service_worker: 'src/background.js' } };
const settings = { language: 'en', skipKey: 'saved-skip-key', 'ai:Gemini': { key: 'saved-ai-key' }, preference: 'PolyVSP' };
const json = value => ({ ok: true, json: async () => value });
const bundle = name => readFileSync('dist/src/' + name + '.js', 'utf8');

function storageFor(data) {
  const listeners = [];
  return {
    local: {
      get: async keys => Object.fromEntries([].concat(keys).filter(key => key in data).map(key => [key, data[key]])),
      set: async items => {
        Object.assign(data, items);
        const changes = Object.fromEntries(Object.entries(items).map(([key, newValue]) => [key, { newValue }]));
        for (const listener of listeners) listener(changes, 'local');
      }
    },
    onChanged: { addListener: listener => listeners.push(listener) }
  };
}

async function until(condition) {
  for (let i = 0; i < 80; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(condition(), 'Timed out waiting for the update');
}

test('the first use checks the GitHub version file once per browser session and manual checks can refresh it', async () => {
  const data = {};
  let session = {};
  let requests = 0;
  let runningManifest = manifest;
  const tag = 'build-8-abcdef0';
  const digest = 'a'.repeat(64);
  let version = '1.1.2';
  let malformed = false;
  let badge;
  const quizPage = { url: 'https://moodle.example/mod/quiz/attempt.php?attempt=1', tab: { id: 1 }, frameId: 0 };

  function startBackground() {
    const { window } = new JSDOM('', { url: origin + 'background.html', runScripts: 'outside-only' });
    const runtimeListeners = [];
    window.AbortSignal.timeout = AbortSignal.timeout;
    window.fetch = async (url, options) => {
      assert.equal(url, 'https://github.com/axol0ttl/ShareSync/releases/latest/download/syncshare-version.json');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      requests++;
      const asset = { size: 4000, digest: malformed ? 'bad digest' : digest };
      return json({ version, tag, packages: { 'syncshare-chrome.zip': asset, 'syncshare-firefox.xpi': asset } });
    };
    window.browser = Object.assign(new window.Object(), {
      runtime: {
        getManifest: () => runningManifest, getURL: path => origin + path,
        onMessage: { addListener: listener => runtimeListeners.push(listener) }
      },
      action: { setBadgeText: ({ text }) => { badge = text; } },
      storage: { ...storageFor(data), session: storageFor(session).local }
    });
    window.eval(bundle('background'));
    const check = (force = false, sender = { url: origin + 'options.html' }) =>
      runtimeListeners[0]({ channel: 'syncshare', op: 'check-update', force }, sender);
    return { window, check };
  }

  let background = startBackground();
  try {
    assert.equal(requests, 0);
    const [panel, settings] = await Promise.all([background.check(false, quizPage), background.check()]);
    assert.equal(panel.value.status, 'available');
    assert.equal(settings.value, panel.value);
    assert.equal(badge, '↑');
    assert.equal(data.syncshareUpdate.release.url, github + tag + '/syncshare-chrome.zip');
    assert.equal(data.syncshareUpdate.release.digest, digest);
    assert.equal(requests, 1);

    background.window.close();
    background = startBackground();
    assert.equal((await background.check(true, quizPage)).value.status, 'available');
    assert.equal(requests, 1);

    version = manifest.version;
    assert.equal((await background.check(true)).value.status, 'current');
    assert.equal(requests, 2);
    assert.equal(badge, '');

    background.window.close();
    session = {};
    version = '1.1.0';
    runningManifest = { ...manifest, background: { scripts: ['src/background.js'] } };
    background = startBackground();
    assert.equal(requests, 2);
    assert.equal((await background.check()).value.status, 'current');
    assert.equal(requests, 3);

    version = '1.2.0';
    malformed = true;
    assert.equal((await background.check(true)).value.status, 'error');
    assert.equal(badge, '');
    malformed = false;
    assert.equal((await background.check(true)).value.release.url, github + tag + '/syncshare-firefox.xpi');
  } finally { background.window.close(); }
});

function directory(files, prefix = '', failWrite = () => false) {
  return {
    getDirectoryHandle: async name => directory(files, prefix + name + '/', failWrite),
    getFileHandle: async (name, { create } = {}) => {
      const path = prefix + name;
      if (!files.has(path)) {
        if (!create) throw new DOMException('Missing file', 'NotFoundError');
        files.set(path, new Uint8Array());
      }
      return {
        getFile: async () => ({ text: async () => Buffer.from(files.get(path)).toString(), arrayBuffer: async () => Uint8Array.from(files.get(path)).buffer }),
        createWritable: async () => {
          let pending;
          return {
            write: async value => {
              if (failWrite(path)) throw new Error('Simulated disk failure');
              pending = typeof value === 'string' ? strToU8(value) : new Uint8Array(value);
            },
            close: async () => { files.set(path, pending); },
            abort: async () => {}
          };
        }
      };
    },
    removeEntry: async name => { files.delete(prefix + name); }
  };
}

test('approved Chrome updates verify the folder and package, restore failed writes, and keep settings', async () => {
  const oldFiles = () => new Map([
    ['manifest.json', strToU8(JSON.stringify(manifest))], ['options.html', strToU8('old settings page')]
  ]);
  const running = oldFiles();
  const wrong = oldFiles();
  const next = { ...manifest, version: '1.1.2' };
  const archive = zipSync({
    'options.html': strToU8('new settings page'), 'manifest.json': strToU8(JSON.stringify(next)),
    'syncshare-build.json': strToU8('{"build":9}'), 'src/options.js': strToU8('/* new options */'),
    'src/background.js': strToU8('/* new background */'), 'src/assistant.js': strToU8('/* new assistant */')
  });
  const release = {
    version: next.version, build: 9, size: archive.byteLength, digest: createHash('sha256').update(archive).digest('hex'),
    url: github + 'build-9-abcdef0/syncshare-chrome.zip'
  };
  const data = { ...settings, polyvspCatalog: { schema: 1, time: Date.now(), courses: [{ title: 'Cached subject', url: 'https://polyvsp.ru/course/' }] } };
  const { window } = new JSDOM(readFileSync('dist/options.html', 'utf8'), { url: origin + 'options.html', runScripts: 'outside-only' });
  const el = id => window.document.getElementById(id);
  let picked = directory(wrong);
  let fail = true;
  let reloaded = 0;
  let downloads = 0;
  window.AbortSignal.timeout = AbortSignal.timeout;
  Object.defineProperty(window.crypto, 'subtle', { value: webcrypto.subtle });
  Object.defineProperty(window.navigator, 'locks', { value: { request: async (name, options, run) => run({}) } });
  window.showDirectoryPicker = async () => picked;
  window.fetch = async url => {
    if (url === release.url) {
      downloads++;
      const bytes = archive.slice();
      if (downloads === 1) bytes[0] ^= 255;
      return { ok: true, arrayBuffer: async () => bytes.buffer };
    }
    const file = running.get(url.slice(origin.length));
    return { ok: !!file, text: async () => Buffer.from(file).toString() };
  };
  window.browser = Object.assign(new window.Object(), {
    runtime: {
      getManifest: () => manifest, getURL: path => origin + path, reload: () => { reloaded++; },
      sendMessage: async message => {
        assert.equal(message.op, 'check-update');
        return { value: { status: 'available', release } };
      }
    },
    management: { getSelf: async () => ({ installType: 'development' }) },
    tabs: { getCurrent: async () => ({ id: 1 }), query: async () => [] },
    storage: storageFor(data)
  });

  try {
    window.eval(bundle('options'));
    await until(() => !el('install-update').hidden);
    assert.equal(el('update-title').textContent, 'ShareSync 1.1.2 · build 9 is available');
    assert.equal(downloads, 0);
    el('install-update').click();
    await until(() => el('update-status').textContent.includes('current ShareSync'));
    assert.deepEqual(wrong, oldFiles());
    assert.equal(downloads, 0);

    picked = directory(running, '', path => {
      if (path !== 'manifest.json' || !fail) return false;
      fail = false;
      return true;
    });
    el('install-update').click();
    await until(() => el('update-status').textContent.includes('failed verification'));
    assert.deepEqual(running, oldFiles());
    el('install-update').click();
    await until(() => el('update-status').textContent.includes('Could not install'));
    assert.deepEqual(running, oldFiles());
    assert.equal(reloaded, 0);

    el('install-update').click();
    await until(() => reloaded === 1);
    assert.equal(Buffer.from(running.get('options.html')).toString(), 'new settings page');
    assert.deepEqual(JSON.parse(Buffer.from(running.get('manifest.json')).toString()), next);
    for (const [key, value] of Object.entries(settings)) assert.deepEqual(data[key], value);
  } finally { window.close(); }
});
