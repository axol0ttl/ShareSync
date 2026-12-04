import { browser } from '../assistant/api';
import { maxPackageBytes, releaseRepo, updateStateKey } from '../shared/updates';

const releasePage = 'https://github.com/' + releaseRepo + '/releases';
const versionFile = releasePage + '/latest/download/syncshare-version.json';
const versionPattern = /^\d{1,5}(?:\.\d{1,5}){0,3}$/;
const buildTagPattern = /^build-(\d{1,12})-[\da-f]{7,40}$/;
let pending;

function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return difference;
  }
  return 0;
}

async function findUpdate(installed, isChrome) {
  const response = await fetch(versionFile, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('GitHub returned HTTP ' + response.status);
  const { version, tag, packages } = await response.json();
  const buildMatch = typeof tag === 'string' && buildTagPattern.exec(tag);
  if (typeof version !== 'string' || !versionPattern.test(version) || !buildMatch) throw new Error('Invalid release metadata');
  if (compareVersions(version, installed) <= 0) return null;

  const name = isChrome ? 'syncshare-chrome.zip' : 'syncshare-firefox.xpi';
  const { size, digest } = packages?.[name] || {};
  if (!Number.isSafeInteger(size) || size <= 0 || size > maxPackageBytes ||
      typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid release package metadata');
  const url = `${releasePage}/download/${tag}/${name}`;
  return { version, build: Number(buildMatch[1]), url, size, digest };
}

async function check(force) {
  const { [updateStateKey]: state } = await browser.storage.local.get(updateStateKey);
  if (!force && (await browser.storage.session.get(updateStateKey))[updateStateKey]) return state;

  const manifest = browser.runtime.getManifest();
  const installed = manifest.version;
  let result;
  try {
    const release = await findUpdate(installed, !!manifest.background?.service_worker);
    result = { status: release ? 'available' : 'current', release };
  } catch {
    const release = state?.installed === installed ? state.release : null;
    result = { status: 'error', release };
  }
  const updated = { ...result, installed };
  await browser.storage.local.set({ [updateStateKey]: updated });
  await browser.storage.session.set({ [updateStateKey]: true });
  await Promise.resolve(browser.action?.setBadgeText({ text: updated.release ? '↑' : '' })).catch(() => {});
  return updated;
}

export function checkUpdates(force = false) {
  if (!pending) pending = check(force).finally(() => { pending = null; });
  return pending;
}
