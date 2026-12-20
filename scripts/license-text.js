// Builds build/license.txt, the page the installer shows before "I agree":
// a short plain-words summary, then the full LICENSE as plain text (the
// installer can't show Markdown, so ** and links would appear raw).
// Run: node scripts/license-text.js   (test/license.test.js checks it's current)
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HEADER = `Driftwave Media Player
Copyright (c) 2026 HungrySkull64

In plain words: Driftwave is free. You can use it, share it and change it for
any noncommercial purpose, as long as this license and the copyright notice
stay with it. You may NOT sell Driftwave, or a copy or changed version of it,
or use it for any commercial purpose. The full license below is what counts.

When you stream or save media from websites, you are responsible for following
their terms and copyright law. Some visualizers flash and strobe: if flashing
lights affect you, please skip them. See DISCLAIMER.md on the project page:
https://github.com/HungrySkull64/driftwave-media-player

FFmpeg, Electron and the other included parts keep their own licenses (see
THIRD_PARTY_NOTICES.md on the project page).

${'-'.repeat(80)}

`;

/** Markdown license text -> plain text. */
function plain(md) {
  return md
    .replace(/\[([^\]]+)\]\(#[^)]*\)/g, '$1')   // [Section](#anchor) -> Section
    .replace(/<(https?:[^>]+)>/g, '$1')          // <url> -> url
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')     // **bold**, ***bold italic***
    .replace(/^#{1,6} +(.*)$/gm, (_m, h) => h.toUpperCase());
}

function build() {
  return HEADER + plain(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'));
}

if (require.main === module) fs.writeFileSync(path.join(ROOT, 'build', 'license.txt'), build());
module.exports = { build, plain };
