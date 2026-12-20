'use strict';
// App updates: checking GitHub and installing a verified new version.
const { app, net, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { loadConfig, saveConfig, sha256 } = require('./config');
const { run, ytDlpPath } = require('./tools');
const { newer } = require('./util');

// ---------------------------------------------------------------- Updates
const REPO = 'HungrySkull64/driftwave-media-player';
let latestRelease = null;
/** Ask GitHub for the newest published release of Driftwave. */
async function checkAppUpdate() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.status === 404) return { ok: true, version: app.getVersion(), available: false, note: 'No releases published yet' };
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const rel = await res.json();
    const setup = (rel.assets || []).find((a) => /setup.*\.exe$/i.test(a.name));
    // Only trust the installer's own GitHub address and its published SHA-256.
    const sha = /^sha256:([0-9a-f]{64})$/i.exec(setup?.digest || '')?.[1]?.toLowerCase() || null;
    const okUrl = /^https:\/\/(github\.com|objects\.githubusercontent\.com)\//.test(setup?.browser_download_url || '');
    latestRelease = { tag: rel.tag_name, page: rel.html_url, setup: setup && sha && okUrl ? { url: setup.browser_download_url, name: path.basename(setup.name).replace(/[^\w.-]/g, '_'), size: setup.size, sha } : null };
    saveConfig({ appChecked: Date.now() });
    return { ok: true, version: app.getVersion(), latest: rel.tag_name, available: newer(rel.tag_name, app.getVersion()), canInstall: !!setup && process.platform === 'win32' };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}
/** Download the new installer and run it; it replaces this version and restarts. */
async function installUpdate(sender) {
  const send = (text) => { if (!sender.isDestroyed()) sender.send('update-status', text); };
  try {
    if (!latestRelease) await checkAppUpdate();
    if (!latestRelease?.setup) { if (latestRelease?.page) shell.openExternal(latestRelease.page); return { ok: false, error: 'Opened the release page' }; }
    send('Downloading the update…');
    const res = await net.fetch(latestRelease.setup.url);
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
    const data = Buffer.from(await res.arrayBuffer());
    // Refuse anything that doesn't match the SHA-256 GitHub published for this file.
    if (sha256(data) !== latestRelease.setup.sha) throw new Error("The download didn't match GitHub's checksum, so it was not run");
    const file = path.join(app.getPath('temp'), latestRelease.setup.name);
    fs.writeFileSync(file, data);
    send('Starting the installer…');
    // The setup wizard runs silently for updates (/S) and starts Driftwave again
    // when done. Installs under Program Files were made "for all users".
    const allUsers = /^[a-z]:\\program files/i.test(process.execPath);
    spawn(file, ['/S', '--force-run', ...(allUsers ? ['/allusers'] : [])], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 800);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}
async function updateInfo() {
  const cfg = loadConfig();
  let ytVersion = null;
  try { if (fs.existsSync(ytDlpPath())) ytVersion = (await run(ytDlpPath(), ['--version'], 20000)).trim(); } catch { /* ignore */ }
  return { version: app.getVersion(), ytVersion, ytChecked: cfg.ytDlpChecked || null };
}

module.exports = { checkAppUpdate, installUpdate, updateInfo };
