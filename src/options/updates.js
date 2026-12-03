import { browser, send } from '../assistant/api';
import { updateStateKey } from '../shared/updates';
import { installUpdate, UpdateError } from './install-update';
import { showMessage } from './locale';

export async function setupUpdates() {
  const el = id => document.getElementById(id);
  const panel = el('update');
  const title = el('update-title');
  const instructions = el('update-instructions');
  const status = el('update-status');
  const install = el('install-update');
  const download = el('download-update');
  const check = el('check-update');
  const isChrome = !!browser.runtime.getManifest().background?.service_worker;
  const canWrite = isChrome && typeof window.showDirectoryPicker === 'function' && !!navigator.locks;
  const extension = canWrite && browser.management?.getSelf ? await browser.management.getSelf().catch(() => null) : null;
  const isUnpacked = extension?.installType === 'development';
  const inTab = isUnpacked && !!await browser.tabs.getCurrent();
  if (!inTab) {
    delete install.dataset.msg;
    showMessage(install, 'openUpdater');
  }
  let release;
  let installing = false;

  function display(state, announce = false) {
    release = state?.release;
    panel.hidden = !release && !announce;
    install.hidden = !release?.digest || !isUnpacked;
    download.hidden = !release;
    if (release) {
      download.href = release.url;
      showMessage(title, release.build ? 'updateAvailableBuild' : 'updateAvailable', release.version, release.build);
      showMessage(instructions, install.hidden ? (isChrome ? 'updateChromeManually' : 'updateFirefoxManually') : 'updatePickFolder');
    } else {
      download.removeAttribute('href');
      showMessage(title, state?.status === 'error' ? 'updateCheckFailed' : 'updateCurrent');
      showMessage(instructions, null);
    }
  }

  async function checkForUpdates(force) {
    check.disabled = true;
    try { display(await send('check-update', { force }), force); }
    catch { display({ status: 'error', release }, force); }
    finally { check.disabled = false; }
  }

  install.onclick = async () => {
    if (!release || installing) return;
    if (!inTab) {
      await browser.runtime.openOptionsPage();
      return;
    }
    const selected = release;
    installing = install.disabled = check.disabled = true;
    status.hidden = true;
    try {
      const folder = await window.showDirectoryPicker({ id: 'syncshare-install', mode: 'readwrite' });
      status.hidden = false;
      showMessage(status, 'updateInstalling');
      await installUpdate(folder, selected);
      browser.runtime.reload();
    } catch (error) {
      if (error.name !== 'AbortError') {
        status.hidden = false;
        showMessage(status, error instanceof UpdateError ? error.message : 'updateInstallFailed');
      }
    } finally { installing = install.disabled = check.disabled = false; }
  };

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[updateStateKey] && !installing) display(changes[updateStateKey].newValue);
  });
  check.onclick = () => checkForUpdates(true);
  await checkForUpdates(false);
}
