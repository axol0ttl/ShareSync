import { unzipSync, strFromU8 } from 'fflate';
import { browser } from '../assistant/api';
import { maxPackageBytes } from '../shared/updates';

const maxUnpackedBytes = 16 * 1024 * 1024;
const packagePath = /^(?:manifest\.json|options\.html|syncshare-build\.json|src\/[a-z\d][a-z\d.-]*\.(?:js|txt)|styles\/[a-z\d-]+\.css|icons\/(?:icon@\d+\.png|credits\.txt)|_locales\/[a-z][a-z\d_]*\/messages\.json)$/i;

export class UpdateError extends Error {}

async function writeFile(handle, contents) {
  const writable = await handle.createWritable();
  try {
    await writable.write(contents);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

async function installedResource(name) {
  return fetch(browser.runtime.getURL(name), { cache: 'no-store' });
}

async function verifyFolder(folder) {
  const marker = 'syncshare-probe-' + crypto.randomUUID() + '.txt';
  try {
    const manifest = await folder.getFileHandle('manifest.json');
    const running = await installedResource('manifest.json');
    if (!running.ok || await (await manifest.getFile()).text() !== await running.text()) throw new Error();
  } catch { throw new UpdateError('updateWrongFolder'); }

  const handle = await folder.getFileHandle(marker, { create: true });
  try {
    await writeFile(handle, marker);
    const response = await installedResource(marker);
    if (!response.ok || await response.text() !== marker) throw new Error();
  } catch { throw new UpdateError('updateWrongFolder'); }
  finally { await folder.removeEntry(marker); }
}

async function downloadPackage(release) {
  const response = await fetch(release.url, { credentials: 'omit', signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new UpdateError('updateDownloadFailed');
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength !== release.size || buffer.byteLength > maxPackageBytes) throw new UpdateError('updateVerificationFailed');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  const digest = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  if (digest !== release.digest) throw new UpdateError('updateVerificationFailed');

  try {
    const paths = new Set();
    let total = 0;
    const files = unzipSync(new Uint8Array(buffer), { filter({ name, originalSize }) {
      if (name.endsWith('/') && originalSize === 0) return false;
      total += originalSize;
      const path = name.toLowerCase();
      if (!packagePath.test(name) || paths.has(path) || total > maxUnpackedBytes) throw new Error('Invalid ZIP entry');
      paths.add(path);
      return true;
    } });
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    const build = JSON.parse(strFromU8(files['syncshare-build.json'])).build;
    const current = browser.runtime.getManifest();
    if (manifest.name !== current.name || manifest.key !== current.key || manifest.manifest_version !== 3 ||
        manifest.version !== release.version || build !== release.build || manifest.background?.service_worker !== 'src/background.js' ||
        !files['options.html'] || !files['src/options.js'] || !files['src/background.js'] || !files['src/assistant.js']) throw new Error('Invalid package');
    return files;
  } catch { throw new UpdateError('updateVerificationFailed'); }
}

async function replaceFiles(folder, files) {
  const backups = [];
  async function replace(path, contents) {
    const parts = path.split('/');
    const name = parts.pop();
    let parent = folder;
    for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
    let handle;
    let original;
    try { handle = await parent.getFileHandle(name); }
    catch (error) { if (error.name !== 'NotFoundError') throw error; }
    if (handle) original = await (await handle.getFile()).arrayBuffer();
    else handle = await parent.getFileHandle(name, { create: true });
    backups.push({ parent, name, handle, original });
    await writeFile(handle, contents);
  }

  try {
    for (const [path, contents] of Object.entries(files)) {
      if (path !== 'manifest.json') await replace(path, contents);
    }
    await replace('manifest.json', files['manifest.json']);
  } catch {
    let rollbackFailed = false;
    for (const { parent, name, handle, original } of backups.reverse()) {
      try {
        if (original) await writeFile(handle, original);
        else await parent.removeEntry(name);
      } catch { rollbackFailed = true; }
    }
    throw new UpdateError(rollbackFailed ? 'updateRollbackFailed' : 'updateInstallFailed');
  }
}

export function installUpdate(folder, release) {
  return navigator.locks.request('syncshare-update', { ifAvailable: true }, async lock => {
    if (!lock) throw new UpdateError('updateAlreadyInstalling');
    await verifyFolder(folder);
    const files = await downloadPackage(release);
    await replaceFiles(folder, files);
  });
}
