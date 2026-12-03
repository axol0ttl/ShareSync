import { browser } from '../assistant/api';
import { maxPackageBytes, releaseRepo, updateStateKey } from '../shared/updates';

const api = 'https://api.github.com/repos/' + releaseRepo;
const releasePage = 'https://github.com/' + releaseRepo + '/releases';
const alarmName = 'syncshare-release-check';
const periodInMinutes = 360;
const versionPattern = /^\d{1,5}(?:\.\d{1,5}){0,3}$/;
const buildTagPattern = /^build-(\d{1,12})-[\da-f]{7,40}$/;
let pending;

async function github(path, accept = 'application/vnd.github+json') {
  return fetch(api + path, { headers: { Accept: accept }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
}

function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return difference;
  }
  return 0;
}

async function findUpdate(installed, build, isChrome) {
  const response = await github('/releases/latest');
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('GitHub returned HTTP ' + response.status);
  const release = await response.json();
  if (release.draft || release.prerelease) return null;
  const tag = release.tag_name;
  const buildMatch = buildTagPattern.exec(tag);
  let version = typeof tag === 'string' ? tag.replace(/^v/, '') : '';
  if (buildMatch) {
    const metadata = await github('/contents/package.json?ref=' + encodeURIComponent(tag), 'application/vnd.github.raw+json');
    if (!metadata.ok) throw new Error('GitHub returned HTTP ' + metadata.status + ' for the release version');
    version = (await metadata.json()).version;
  }
  if (!versionPattern.test(version)) return null;
  const releaseBuild = buildMatch ? Number(buildMatch[1]) : 0;
  const comparison = compareVersions(version, installed);
  if (comparison < 0 || (comparison === 0 && (!build || releaseBuild <= build))) return null;

  const name = isChrome ? 'syncshare-chrome.zip' : 'syncshare-firefox.xpi';
  const url = `${releasePage}/download/${tag}/${name}`;
  const packageAsset = release.assets?.find(asset => asset.name === name && asset.state === 'uploaded' && asset.browser_download_url === url);
  if (!packageAsset || !Number.isSafeInteger(packageAsset.size) || packageAsset.size <= 0 || packageAsset.size > maxPackageBytes) return null;
  const digest = /^sha256:([a-f0-9]{64})$/.exec(packageAsset.digest)?.[1];
  return { version, build: releaseBuild, url, size: packageAsset.size, digest: digest || null };
}

async function localBuild() {
  const response = await fetch(browser.runtime.getURL('syncshare-build.json'));
  return response.ok ? (await response.json()).build : 0;
}

async function check(force) {
  const manifest = browser.runtime.getManifest();
  const build = await localBuild();
  const installed = `${manifest.version}:${build}`;
  const { [updateStateKey]: state } = await browser.storage.local.get(updateStateKey);
  const previous = state?.installed === installed ? state : null;
  const interval = previous?.status === 'error' ? 30 : periodInMinutes;
  if (!force && previous && Date.now() - previous.checkedAt < interval * 60000) return previous;

  let result;
  try {
    const release = await findUpdate(manifest.version, build, !!manifest.background?.service_worker);
    result = { status: release ? 'available' : 'current', release };
  } catch {
    result = { status: 'error', release: previous?.release || null };
  }
  const updated = { ...result, installed, checkedAt: Date.now() };
  await browser.storage.local.set({ [updateStateKey]: updated });
  await Promise.resolve(browser.action?.setBadgeText({ text: updated.release ? '↑' : '' })).catch(() => {});
  return updated;
}

export function checkUpdates(force = false) {
  if (!pending) pending = check(force).finally(() => { pending = null; });
  return pending;
}

export function watchForUpdates() {
  async function start() {
    if (!await browser.alarms.get(alarmName)) browser.alarms.create(alarmName, { periodInMinutes });
    await checkUpdates();
  }
  const run = () => start().catch(() => {});
  browser.runtime.onInstalled.addListener(run);
  browser.runtime.onStartup.addListener(run);
  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === alarmName) checkUpdates().catch(() => {});
  });
}
