const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash, webcrypto } = require('node:crypto');
const { JSDOM } = require('jsdom');
const { zipSync, strToU8 } = require('fflate');

const origin = 'chrome-extension://test/';
const github = 'https://github.com/axol0ttl/syncshare/releases/download/';
const manifest = { name: 'SyncShare', version: '1.1.1', manifest_version: 3, background: { service_worker: 'src/background.js' } };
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

test('scheduled GitHub checks compare release builds, cache results and reject pre-releases', async () => {
  const { window } = new JSDOM('', { url: origin + 'background.html', runScripts: 'outside-only' });
  const data = {};
  const runtimeListeners = [];
  let startup, alarmListener, alarm;
  let requests = 0;
  let runningManifest = manifest;
  let tag = 'build-8-abcdef0';
  let prerelease = false;
  const digest = 'a'.repeat(64);
  let badge;
  window.AbortSignal.timeout = AbortSignal.timeout;
  window.fetch = async (url, options) => {
    if (url === origin + 'syncshare-build.json') return json({ build: 7 });
    assert.ok(url.startsWith('https://api.github.com/repos/axol0ttl/syncshare/'));
    assert.equal(options.credentials, 'omit');
    requests++;
    if (url.endsWith('/releases/latest')) {
      const asset = name => ({ name, state: 'uploaded', size: 4000, digest: 'sha256:' + digest, browser_download_url: github + tag + '/' + name });
      return json({ tag_name: tag, prerelease, assets: [asset('syncshare-chrome.zip'), asset('syncshare-firefox.xpi')] });
    }
    assert.ok(url.endsWith('/contents/package.json?ref=' + tag));
    return json({ version: '1.1.1' });
  };
  window.browser = Object.assign(new window.Object(), {
    runtime: {
      getManifest: () => runningManifest, getURL: path => origin + path,
      onMessage: { addListener: listener => runtimeListeners.push(listener) },
      onStartup: { addListener: listener => { startup = listener; } },
      onInstalled: { addListener() {} }
    },
    alarms: { get: async () => alarm, create: (name, options) => { alarm = { name, ...options }; }, onAlarm: { addListener: listener => { alarmListener = listener; } } },
    action: { setBadgeText: ({ text }) => { badge = text; } },
    storage: storageFor(data)
  });

  try {
    window.eval(bundle('background'));
    startup();
    await until(() => data.syncshareUpdate?.status === 'available' && badge === '↑');
    assert.equal(alarm.periodInMinutes, 360);
    assert.equal(data.syncshareUpdate.release.url, github + tag + '/syncshare-chrome.zip');
    assert.equal(data.syncshareUpdate.release.digest, digest);
    assert.equal(requests, 2);
    const check = (force = false) => runtimeListeners[0]({ channel: 'syncshare', op: 'check-update', force }, { url: origin + 'options.html' });
    await check();
    assert.equal(requests, 2);

    tag = 'build-9-abcdef0';
    prerelease = true;
    assert.equal((await check(true)).value.status, 'current');
    assert.equal(badge, '');
    assert.equal(requests, 3);

    tag = 'build-7-abcdef0';
    prerelease = false;
    data.syncshareUpdate.checkedAt = 0;
    alarmListener({ name: alarm.name });
    await until(() => data.syncshareUpdate.checkedAt > 0);
    assert.equal(data.syncshareUpdate.release, null);
    assert.equal(requests, 5);

    tag = 'v1.2.0';
    runningManifest = { ...manifest, background: { scripts: ['src/background.js'] } };
    assert.equal((await check(true)).value.release.url, github + tag + '/syncshare-firefox.xpi');
  } finally { window.close(); }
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
    assert.equal(el('update-title').textContent, 'SyncShare 1.1.2 · build 9 is available');
    assert.equal(downloads, 0);
    el('install-update').click();
    await until(() => el('update-status').textContent.includes('current SyncShare'));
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
