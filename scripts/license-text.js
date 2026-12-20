// Builds build/license.txt, the page the installer shows before "I agree":
// a formal license notice, then the full LICENSE as plain text (the
// installer can't show Markdown, so ** and links would appear raw).
// Run: node scripts/license-text.js   (test/license.test.js checks it's current)
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HEADER = `DRIFTWAVE MEDIA PLAYER
LICENSE NOTICE

Copyright (c) 2026 HungrySkull Media. All rights not expressly granted are reserved.

1. License. Driftwave Media Player (the "Software") is licensed, not sold,
under the PolyForm Noncommercial License 1.0.0, reproduced in full below. By
installing, copying or using the Software, you agree to be bound by its terms.

2. Noncommercial Use Only. You may use, copy, modify and distribute the
Software solely for noncommercial purposes. Selling the Software, licensing it
for a fee, or otherwise exploiting the Software or any copy or derivative work
of it for commercial purposes is prohibited without the prior written
permission of the copyright holder.

3. Notices. Any copy or derivative work of the Software that you distribute
must include this notice and the license below.

4. Content and Third-Party Services. The Software does not host, provide or
endorse any content. You are solely responsible for ensuring that your use of
the Software, including streaming or saving media from third-party websites,
complies with applicable law and with those websites' terms of service.

5. Photosensitivity. Certain visualizations contain flashing lights and
rapidly changing patterns that may trigger seizures in persons with
photosensitive epilepsy. Use them with caution, and stop immediately if you
experience any discomfort.

6. Third-Party Components. FFmpeg, Electron and other components included with
the Software are licensed under their own terms, as listed in
THIRD_PARTY_NOTICES.md at
https://github.com/HungrySkull64/driftwave-media-player.

7. No Warranty. The Software is provided "as is", without warranty of any
kind. To the fullest extent permitted by law, the copyright holder shall not
be liable for any damages arising from the use of the Software.

In the event of any conflict between this notice and the license below, the
license governs.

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
