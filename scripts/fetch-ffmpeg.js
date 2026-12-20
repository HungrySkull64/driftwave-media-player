'use strict';
/*
 * Downloads the FFmpeg build that ships inside Driftwave (Windows, Linux or Mac),
 * checks it against the published SHA-256 checksum, and unpacks ffmpeg(.exe)
 * plus its licence into build/ffmpeg/. Also writes SOURCE.txt saying exactly
 * which FFmpeg source it was built from (FFmpeg is GPL: its source must stay
 * available to anyone who gets the binary).
 *
 *   node scripts/fetch-ffmpeg.js [--platform=win32|linux|darwin] [--arch=x64|arm64] [--force]
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

// Which FFmpeg to fetch: this computer's, unless --platform=win32|linux|darwin
// and --arch=x64|arm64 say otherwise (CI builds both Mac kinds on one runner).
const argOf = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1];
const PLATFORM = argOf('platform') || process.platform;
const ARCH = argOf('arch') || process.arch;
const EXE = PLATFORM === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
// Windows and Linux: yt-dlp's FFmpeg builds (GPL). Mac: Martin Riedl's signed
// release builds (GPL), as yt-dlp doesn't make Mac builds.
const YTDLP = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/';
const NAME = PLATFORM === 'win32' ? 'ffmpeg-master-latest-win64-gpl.zip'
  : PLATFORM === 'linux' ? `ffmpeg-master-latest-${ARCH === 'arm64' ? 'linuxarm64' : 'linux64'}-gpl.tar.xz`
    : 'ffmpeg.zip';
const MAC_URL = `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${ARCH === 'arm64' ? 'arm64' : 'amd64'}/release/ffmpeg.zip`;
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

/** Download the archive and check its published SHA-256. Returns { buf, sha, url }. */
async function download() {
  if (PLATFORM === 'darwin') {
    const res = await fetch(MAC_URL, { redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${MAC_URL}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // The redirect lands on a versioned file; its checksum sits beside it.
    const want = (await get(`${res.url}.sha256`)).toString('utf8').trim().split(/\s+/)[0];
    return { buf, want, url: res.url };
  }
  const sums = (await get(YTDLP + 'checksums.sha256')).toString('utf8');
  const want = (sums.split('\n').find((l) => l.trim().endsWith(NAME)) || '').split(/\s+/)[0];
  return { buf: await get(YTDLP + NAME), want, url: YTDLP + NAME };
}

(async () => {
  const stamp = path.join(OUT, 'TARGET');
  const target = `${PLATFORM}-${ARCH}`;
  const same = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() === target : PLATFORM === 'win32';
  if (!process.argv.includes('--force') && same && fs.existsSync(path.join(OUT, EXE)) && fs.existsSync(path.join(OUT, 'SOURCE.txt'))) {
    console.log('FFmpeg already in build/ffmpeg (use --force to refresh)');
    return;
  }
  const { buf: zip, want, url } = await download();
  if (!/^[a-f0-9]{64}$/i.test(want || '')) throw new Error('No checksum published for ' + url);
  const have = crypto.createHash('sha256').update(zip).digest('hex');
  if (have !== want.toLowerCase()) throw new Error('FFmpeg checksum mismatch');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-'));
  const zipPath = path.join(tmp, NAME);
  fs.writeFileSync(zipPath, zip);
  if (NAME.endsWith('.tar.xz')) execFileSync('tar', ['-xJf', zipPath, '-C', tmp]);
  else if (process.platform === 'win32') execFileSync('tar', ['-xf', zipPath, '-C', tmp]);
  else execFileSync('unzip', ['-q', '-o', zipPath, '-d', tmp]);

  const exe = find(tmp, EXE);
  let lic = find(tmp, 'LICENSE.txt');
  if (!exe) throw new Error('FFmpeg archive looked wrong');
  // The exact FFmpeg version is baked into the binary: a git build such as
  // N-130249-gb7fe65b00b-20261218, or a release such as "ffmpeg version 9.1".
  const bin = fs.readFileSync(exe).toString('latin1');
  const ver = (/N-\d+-g[0-9a-f]{7,40}(?:-\d{8})?/.exec(bin) || [])[0] || '';
  const hash = (/-g([0-9a-f]{7,40})/.exec(ver) || [])[1] || '';
  // Mac downloads land on a versioned path such as .../1795207104_9.1/ffmpeg.zip.
  const release = hash ? '' : ((/ffmpeg version (?:n)?(\d+\.\d+(?:\.\d+)?)/.exec(bin) || [])[1]
    || (/\/\d+_(\d+\.\d+(?:\.\d+)?)\//.exec(url) || [])[1] || '');
  if (!lic) {
    // Mac builds come without a licence file: use FFmpeg's own GPLv3 text.
    const ref = release ? `n${release}` : 'master';
    const txt = await get(`https://raw.githubusercontent.com/FFmpeg/FFmpeg/${ref}/COPYING.GPLv3`);
    lic = path.join(tmp, 'LICENSE.txt');
    fs.writeFileSync(lic, txt);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(exe, path.join(OUT, EXE));
  if (PLATFORM !== 'win32') fs.chmodSync(path.join(OUT, EXE), 0o755);
  fs.copyFileSync(lic, path.join(OUT, 'LICENSE.txt'));
  fs.writeFileSync(stamp, target);

  // yt-dlp's archive folder name carries the build, e.g. ffmpeg-N-121234-gabc1234-win64-gpl.
  const folder = fs.readdirSync(tmp).find((n) => n.startsWith('ffmpeg-') && !/\.(zip|xz)$/.test(n)) || '';
  const from = PLATFORM === 'darwin'
    ? ['This is an unmodified, signed build from https://ffmpeg.martin-riedl.de', `Downloaded from: ${url}`, 'Build scripts: https://git.martin-riedl.de/ffmpeg/build-script']
    : ['This is an unmodified build from https://github.com/yt-dlp/FFmpeg-Builds', 'Build scripts (which pin every library it was built with): https://github.com/yt-dlp/FFmpeg-Builds'];
  const src = hash ? `https://github.com/FFmpeg/FFmpeg/archive/${hash}.tar.gz`
    : release ? `https://github.com/FFmpeg/FFmpeg/archive/refs/tags/n${release}.tar.gz` : '';
  fs.writeFileSync(path.join(OUT, 'SOURCE.txt'), [
    `FFmpeg (${EXE}) included with Driftwave Media Player (${target})`,
    '',
    `Build: ${folder || NAME}${ver ? ` (FFmpeg ${ver})` : release ? ` (FFmpeg ${release})` : ''}`,
    `SHA-256 of the downloaded archive: ${have}`,
    'Licence: GNU General Public License v3 (see LICENSE.txt next to this file).',
    '',
    ...from,
    hash ? `FFmpeg source for this exact version: https://github.com/FFmpeg/FFmpeg/tree/${hash}`
      : release ? `FFmpeg source for this exact version: https://github.com/FFmpeg/FFmpeg/tree/n${release}` : 'FFmpeg source: https://github.com/FFmpeg/FFmpeg',
    src ? `Source archive: ${src}` : '',
    'A copy of the FFmpeg source is also attached to each Driftwave release on GitHub:',
    'https://github.com/HungrySkull64/driftwave-media-player/releases',
    '',
  ].join('\n'));
  if (hash) fs.writeFileSync(path.join(OUT, 'COMMIT'), hash);
  if (release) fs.writeFileSync(path.join(OUT, 'TAG'), `n${release}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`FFmpeg ready in build/ffmpeg (${target}, ${folder || ver || release || NAME})`);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
