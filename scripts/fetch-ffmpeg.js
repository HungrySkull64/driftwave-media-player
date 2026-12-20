'use strict';
/*
 * Downloads the Windows FFmpeg build that ships inside Driftwave's installer,
 * checks it against the published SHA-256 checksum, and unpacks ffmpeg.exe
 * plus its licence into build/ffmpeg/. Also writes SOURCE.txt saying exactly
 * which FFmpeg source it was built from (FFmpeg is GPL: its source must stay
 * available to anyone who gets the binary).
 *
 *   node scripts/fetch-ffmpeg.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const BASE = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/';
const NAME = 'ffmpeg-master-latest-win64-gpl.zip';
const OUT = path.join(__dirname, '..', 'build', 'ffmpeg');

async function get(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function find(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { const r = find(f, name); if (r) return r; }
    else if (e.name.toLowerCase() === name.toLowerCase()) return f;
  }
  return null;
}

(async () => {
  if (!process.argv.includes('--force') && fs.existsSync(path.join(OUT, 'ffmpeg.exe')) && fs.existsSync(path.join(OUT, 'SOURCE.txt'))) {
    console.log('FFmpeg already in build/ffmpeg (use --force to refresh)');
    return;
  }
  const sums = (await get(BASE + 'checksums.sha256')).toString('utf8');
  const want = (sums.split('\n').find((l) => l.trim().endsWith(NAME)) || '').split(/\s+/)[0];
  if (!/^[a-f0-9]{64}$/i.test(want)) throw new Error('No checksum published for ' + NAME);
  const zip = await get(BASE + NAME);
  const have = crypto.createHash('sha256').update(zip).digest('hex');
  if (have !== want.toLowerCase()) throw new Error('FFmpeg checksum mismatch');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-'));
  const zipPath = path.join(tmp, NAME);
  fs.writeFileSync(zipPath, zip);
  if (process.platform === 'win32') execFileSync('tar', ['-xf', zipPath, '-C', tmp]);
  else execFileSync('unzip', ['-q', '-o', zipPath, '-d', tmp]);

  const exe = find(tmp, 'ffmpeg.exe');
  const lic = find(tmp, 'LICENSE.txt');
  if (!exe || !lic) throw new Error('FFmpeg archive looked wrong');
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(exe, path.join(OUT, 'ffmpeg.exe'));
  fs.copyFileSync(lic, path.join(OUT, 'LICENSE.txt'));

  // The archive's folder name carries the exact FFmpeg git version,
  // e.g. ffmpeg-N-121234-gabc1234-win64-gpl.
  const folder = fs.readdirSync(tmp).find((n) => n.startsWith('ffmpeg-') && !n.endsWith('.zip')) || '';
  // The exact FFmpeg git version is baked into the binary, e.g. N-130249-gb7fe65b00b-20261218.
  const ver = (/N-\d+-g[0-9a-f]{7,40}(?:-\d{8})?/.exec(fs.readFileSync(exe).toString('latin1')) || [])[0] || '';
  const hash = (/-g([0-9a-f]{7,40})/.exec(ver) || [])[1] || '';
  fs.writeFileSync(path.join(OUT, 'SOURCE.txt'), [
    'FFmpeg (ffmpeg.exe) included with Driftwave Media Player',
    '',
    `Build: ${folder || NAME}${ver ? ` (FFmpeg ${ver})` : ''}`,
    `SHA-256 of the downloaded archive: ${have}`,
    'Licence: GNU General Public License v3 (see LICENSE.txt next to this file).',
    '',
    'This is an unmodified build from https://github.com/yt-dlp/FFmpeg-Builds',
    'Build scripts (which pin every library it was built with): https://github.com/yt-dlp/FFmpeg-Builds',
    hash ? `FFmpeg source for this exact version: https://github.com/FFmpeg/FFmpeg/tree/${hash}` : 'FFmpeg source: https://github.com/FFmpeg/FFmpeg',
    hash ? `Source archive: https://github.com/FFmpeg/FFmpeg/archive/${hash}.tar.gz` : '',
    'A copy of the FFmpeg source is also attached to each Driftwave release on GitHub:',
    'https://github.com/HungrySkull64/driftwave-media-player/releases',
    '',
  ].join('\n'));
  if (hash) fs.writeFileSync(path.join(OUT, 'COMMIT'), hash);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`FFmpeg ready in build/ffmpeg (${folder || NAME})`);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
