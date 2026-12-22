'use strict';
// Settings file (config.json) and checksum-verified downloads.
const path = require('path');
const { app, net } = require('electron');
const fs = require('fs');
const { expectedHash } = require('./util');

/** SHA-256 of a buffer, as hex. */
const sha256 = (buf) => require('crypto').createHash('sha256').update(buf).digest('hex');
/** Download a release file and check it against the project's published checksums. */
async function fetchVerified(url, sumsUrl, name) {
  const [res, sums] = await Promise.all([net.fetch(url), net.fetch(sumsUrl)]);
  if (!res.ok) throw new Error(`Couldn't download ${name} (HTTP ${res.status})`);
  if (!sums.ok) throw new Error(`Couldn't download ${name}'s checksums (HTTP ${sums.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const want = expectedHash(await sums.text(), name);
  if (!want) throw new Error(`No published checksum for ${name}`);
  if (sha256(buf) !== want) throw new Error(`${name} failed its safety check (checksum mismatch), not installed`);
  return buf;
}

// ---------------------------------------------------------------- Settings file
const configFile = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  } catch { return {}; }
}
function saveConfig(patch) {
  const file = configFile(), text = JSON.stringify({ ...loadConfig(), ...patch }, null, 2);
  // Write a copy, then swap it in, so a crash halfway can't lose your settings.
  try {
    fs.writeFileSync(`${file}.tmp`, text);
    fs.renameSync(`${file}.tmp`, file);
  } catch { fs.writeFileSync(file, text); }
}
function getDownloadDir() {
  return loadConfig().downloadDir || path.join(app.getPath('music'), 'Driftwave');
}

/** Where snapshots go (Pictures\Driftwave unless you picked another folder). */
function getSnapDir() {
  return loadConfig().snapDir || path.join(app.getPath('pictures'), 'Driftwave');
}

module.exports = { fetchVerified, getDownloadDir, getSnapDir, loadConfig, saveConfig, sha256 };
