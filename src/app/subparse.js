// Subtitle parsing (SRT and WebVTT). Pure functions: no page or DOM access,
// so `npm test` can check them with plain Node.
'use strict';

function parseTime(x) {
  const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(x);
  return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN;
}
/** SRT and WebVTT into [{start, end, text}]. */
function parseSubs(text) {
  const cues = [];
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const start = parseTime(a), end = parseTime(z);
    if (!isFinite(start) || !isFinite(end) || end - start < 0.05) continue; // YouTube's 10 ms filler cues
    const body = lines.slice(i + 1).join('\n')
      .replace(/<\d{1,2}:\d{2}[^>]*>/g, '')      // word timings in automatic captions
      .replace(/<[^>]+>/g, '')                  // <i>, <font>, <c> …
      .replace(/\{\\[^}]*\}/g, '')              // {\an8} styling
      .replace(/\\N/gi, '\n')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
    if (body) cues.push({ start, end, text: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

// For the tests (in the window, `module` doesn't exist and this does nothing).
if (typeof module !== 'undefined') module.exports = { parseTime, parseSubs }; // eslint-disable-line no-undef
