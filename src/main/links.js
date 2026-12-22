'use strict';
// Links: turning a page (YouTube, Twitch, Bandcamp…) into a playable stream, playlists, captions, the local stream relay.
const { app, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { NODE_RUNTIME, YT_BOT_STEPS, isBotCheck, markDenoFailed, ensureFfmpeg, ensureYtDlp, impersonateFor, impersonateHosts, jsRuntimeFor, run, setYtWorkaround, ytWorkaround } = require('./tools');
const { ytDownload } = require('./saving');
const { audioRank, isYouTube, cleanYouTubeUrl, playlistOf, cookieHeader, webUrl } = require('./util');

// ---------------------------------------------------------------- Open URL
// Experimental: play links. Direct media/stream links play as-is; pages like
// YouTube, Twitch or Kick are turned into a stream URL by yt-dlp, the same open
// source helper VLC and mpv users rely on. It's downloaded on first use.

const DIRECT_MEDIA = /\.(mp3|aac|m4a|ogg|opus|flac|wav|mp4|m4v|webm|mov|mkv|m3u8)(\?|#|$)/i;

/**
 * Streams from other sites normally can't feed the visualizer (browsers mute
 * cross-origin audio for Web Audio). Mark them shareable so visuals keep working.
 */
function allowStreamsInVisualizer() {
  session.defaultSession.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
    // Only the media and stream requests the visualizer reads, not every page or image.
    if (!['media', 'xhr'].includes(details.resourceType)) return cb({});
    const headers = {};
    for (const [k, v] of Object.entries(details.responseHeaders || {})) {
      if (!/^access-control-allow-(origin|credentials)$/i.test(k)) headers[k] = v;
    }
    headers['Access-Control-Allow-Origin'] = ['*'];
    cb({ responseHeaders: headers });
  });
}

/**
 * A stream's playlist (.m3u8) comes from a website and may name any address.
 * The page never needs a file from a network server for one, and Windows would
 * sign in to that server, so refuse those (unless the app itself runs from one).
 */
function blockNetworkFiles() {
  const own = pathToFileURL(path.join(__dirname, '..')).href;
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (d, cb) => {
    cb({ cancel: d.resourceType === 'xhr' && !/^file:\/\/\//i.test(d.url) && !d.url.startsWith(`${own}/`) });
  });
}

/**
 * YouTube ties each stream link to the app that asked for it. Send the same
 * browser identity yt-dlp used, and look like the YouTube site, or the
 * streams answer "forbidden".
 */
let streamUA = null;
function rememberStreamHeaders(h) {
  if (h && h['User-Agent']) streamUA = h['User-Agent'];
}
function dressStreamRequests() {
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['*://*.googlevideo.com/*'] }, (details, cb) => {
    const headers = { ...details.requestHeaders };
    if (streamUA) headers['User-Agent'] = streamUA;
    headers.Origin = 'https://www.youtube.com';
    headers.Referer = 'https://www.youtube.com/';
    cb({ requestHeaders: headers });
  });
}

async function ytPrint(bin, url, format, extra = []) {
  const out = await run(bin, [
    '--no-playlist', '--no-warnings', ...(await jsRuntimeFor(url)), ...extra,
    '-f', format,
    '--print', 'title', '--print', 'is_live', '--print', '%(http_headers)j', '--print', '%(cookies)j', '--print', 'urls',
    url,
  ]);
  const [title, isLive, headersJson, cookiesJson, ...urls] = out.trim().split(/\r?\n/);
  if (!webUrl(urls[0])) throw new Error('No playable stream found');
  let headers = null, cookies = null;
  try { headers = JSON.parse(headersJson); } catch { /* none */ }
  try { cookies = JSON.parse(cookiesJson); } catch { /* none */ }
  return { title: title || url, live: isLive === 'True', url: viaProxy(urls[0], headers, cookies) };
}

// ---------------------------------------------------------------- Stream relay
/**
 * Some sites (TikTok, many others) only hand their video files to requests that
 * carry the site's cookies and "came from" its pages. The window can't send
 * those, so a tiny relay on this computer (127.0.0.1 only) fetches the file with
 * the right credentials and passes it through, seeking included.
 */
const http = require('http');
const relays = new Map();
let relayPort = 0;
// Starts as soon as this module loads; relayPort is set once it's listening.
new Promise((resolve) => {
  const srv = http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    const r = relays.get((req.url || '').split('/')[2]);
    if (!r) { res.writeHead(404); return res.end(); }
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    try {
      // Ask for the file as it is: a compressed answer wouldn't match its stated length.
      const headers = { ...r.headers, 'Accept-Encoding': 'identity' };
      if (req.headers.range) headers.Range = req.headers.range;
      const up = await fetch(r.url, { headers, redirect: 'follow', signal: ac.signal });
      const out = { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes' };
      for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = up.headers.get(k);
        if (v) out[k] = v;
      }
      res.writeHead(up.status, out);
      if (!up.body) return res.end();
      require('stream').Readable.fromWeb(up.body).on('error', () => res.destroy()).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  srv.listen(0, '127.0.0.1', () => { relayPort = srv.address().port; resolve(); });
  srv.on('error', () => resolve());
});
function viaProxy(url, headers, cookies) {
  if (!relayPort || /\.m3u8(\?|$)/i.test(url) || !/^https?:/i.test(url)) return url;
  const cookie = cookieHeader(cookies);
  if (!cookie && !headers?.Referer) return url; // plain links play directly
  const h = { ...(headers || {}) };
  if (cookie) h.Cookie = cookie;
  const id = require('crypto').randomBytes(8).toString('hex');
  relays.set(id, { url, headers: h });
  if (relays.size > 50) relays.delete(relays.keys().next().value);
  return `http://127.0.0.1:${relayPort}/s/${id}/video`;
}

/**
 * YouTube: one call for all the details, then pick the best picture (up to
 * 1080p, preferring H.264 for smooth playback) and the best sound ourselves.
 */

// Without a working JavaScript runtime YouTube only hands out a low-quality
// (360p) stream, so check what we got and retry with the built-in runtime.
const bestHeight = (json) => Math.max(0, ...(json.formats || []).filter((f) => f.url && f.vcodec && f.vcodec !== 'none').map((f) => f.height || 0));
async function youTubeInfo(bin, url) {
  const ask = async (runtime) => JSON.parse(await run(bin, ['--no-playlist', '--no-warnings', ...runtime, ...ytWorkaround(url), '-J', url], 90000));
  const runtime = await jsRuntimeFor(url);
  let json = await ask(runtime);
  const first = json;
  if (!json.is_live && bestHeight(json) < 480 && runtime !== NODE_RUNTIME) {
    try {
      const again = await ask(NODE_RUNTIME);
      if (bestHeight(again) > bestHeight(json)) {
        console.warn('Deno could not unlock YouTube streams; using the built-in runtime from now on');
        markDenoFailed();
        json = again;
      }
    } catch { /* keep what we have */ }
  }
  return { json, first };
}

// A single stream with picture and sound together: lower quality, but the
// most reliable thing YouTube hands out. The last resort before a download.
const safeStream = (json) => (json.formats || [])
  .filter((f) => f.url && /^https?$/.test(f.protocol || '') && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none')
  .sort((a, b) => (b.height || 0) - (a.height || 0))[0]?.url || null;

async function extractYouTube(bin, url) {
  const { json, first } = await youTubeInfo(bin, url);
  const safeUrl = safeStream(first) || safeStream(json);
  const title = json.title || url;
  const live = !!json.is_live;
  const fmts = (json.formats || []).filter((f) => webUrl(f.url)).map((f) => ({ ...f, manifest_url: webUrl(f.manifest_url) }));
  const direct = (f) => /^https?$/.test(f.protocol || '');
  if (live) {
    const hls = fmts.filter((f) => /m3u8/.test(f.protocol || '') && f.vcodec !== 'none').sort((a, b) => (b.height || 0) - (a.height || 0));
    if (hls[0]) { rememberStreamHeaders(hls[0].http_headers); return { title, live, url: hls[0].acodec && hls[0].acodec !== 'none' ? hls[0].url : (hls[0].manifest_url || hls[0].url) }; }
  }
  const score = (f) => (f.height || 0) * 10 + (/^avc1/.test(f.vcodec || '') ? 5 : /^vp0?9/.test(f.vcodec || '') ? 3 : 0) + (f.fps > 30 ? 1 : 0);
  const video = fmts.filter((f) => direct(f) && f.vcodec && f.vcodec !== 'none' && (!f.acodec || f.acodec === 'none') && (f.height || 0) <= 1080)
    .sort((a, b) => score(b) - score(a))[0];
  const audio = fmts.filter((f) => direct(f) && f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
    .sort((a, b) => audioRank(b, json.language) - audioRank(a, json.language) || (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  // A ready-made HLS stream (picture + sound together) is the backup if the
  // separate streams refuse to play.
  // YouTube's HLS variants are often picture-only; the master playlist
  // (manifest_url) carries the sound track too, and hls.js picks both.
  const hlsFmts = fmts.filter((f) => /m3u8/.test(f.protocol || ''));
  const hlsMuxed = hlsFmts.filter((f) => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none' && (f.height || 0) <= 1080)
    .sort((a, b) => score(b) - score(a))[0];
  const master = hlsFmts.find((f) => f.manifest_url)?.manifest_url;
  const hls = hlsMuxed || (master ? { url: master, http_headers: hlsFmts[0].http_headers } : null);
  rememberStreamHeaders((audio || video || hls || {}).http_headers || json.http_headers);
  const subs = live ? [] : youTubeSubs(json);
  const origLang = json.language || audio?.language || null;
  if (audio) return { title, live, url: audio.url, videoUrl: video?.url || null, fallbackUrl: hls?.url || null, safeUrl, subs, origLang };
  if (hls) return { title, live, url: hls.url, safeUrl, subs, origLang };
  const muxed = fmts.filter((f) => direct(f) && f.vcodec !== 'none' && f.acodec !== 'none').sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  if (muxed) return { title, live, url: muxed.url };
  throw new Error('YouTube gave no playable stream for this video');
}

// ---------------------------------------------------------------- Captions (YouTube)
// Captions people uploaded, plus YouTube's automatic ones in the video's own
// language only (not the dozens of machine translations).
const subUrls = new Set();
function youTubeSubs(json) {
  const vtt = (arr) => (arr || []).find((x) => x.ext === 'vtt' && webUrl(x.url));
  const out = [];
  for (const [lang, arr] of Object.entries(json.subtitles || {})) {
    if (/live_chat/i.test(lang)) continue;
    const f = vtt(arr);
    if (f) out.push({ lang, title: f.name || '', url: f.url });
  }
  const auto = json.automatic_captions || {};
  const origKey = Object.keys(auto).find((k) => /-orig$/.test(k)) || (json.language && auto[json.language] ? json.language : null);
  if (origKey) {
    const f = vtt(auto[origKey]);
    if (f) out.push({ lang: origKey.replace(/-orig$/, ''), title: '', url: f.url, auto: true });
  }
  const list = out.slice(0, 40);
  for (const s of list) subUrls.add(s.url);
  if (subUrls.size > 400) subUrls.clear(); // old links expire anyway
  for (const s of list) subUrls.add(s.url);
  return list;
}
async function listPlaylist(bin, pl) {
  const json = JSON.parse(await run(bin, ['--flat-playlist', '--no-warnings', ...impersonateFor(pl.url), '--playlist-end', '500', '-J', pl.url], 120000));
  if (!Array.isArray(json.entries)) return null;
  let entries = json.entries.filter((e) => e && !/^\[(private|deleted)/i.test(e.title || '')).map((e) => {
    let link = e.url || e.webpage_url || '';
    if (!/^https?:/i.test(link) && e.id && /youtube/i.test(e.ie_key || json.extractor || '')) link = `https://www.youtube.com/watch?v=${e.id}`;
    return { id: e.id || '', title: e.title || '', url: link };
  }).filter((e) => /^https?:/i.test(e.url));
  if (pl.startId) {
    const i = entries.findIndex((e) => e.id === pl.startId);
    if (i > 0) entries = entries.slice(i);
  }
  if (entries.length < 2) return null;
  return { title: json.title || 'Playlist', entries: entries.map(({ title, url }) => ({ title, url })) };
}

async function extract(bin, url) {
  const u = new URL(url);
  if (isYouTube(u)) {
    const { url: clean, start } = cleanYouTubeUrl(u);
    return { ...(await extractYouTube(bin, clean)), start, pageUrl: clean };
  }
  // 1) A single stream with both audio and video (HLS for live sites like Twitch).
  try {
    return await ytPrint(bin, url, 'b[protocol^=m3u8]/b[vcodec^=avc]/b[vcodec^=h264]/b');
  } catch (err) {
    if (!/format is not available|No playable stream/i.test(err.message)) throw err;
  }
  // 2) Some sites serve video and audio separately: fetch both, play in sync.
  const [video, audio] = await Promise.all([
    ytPrint(bin, url, 'bv*[height<=1080][vcodec!=none]/bv*').catch(() => null),
    ytPrint(bin, url, 'ba/bestaudio'),
  ]);
  return { ...audio, url: audio.url, videoUrl: video?.url || null };
}

/** The file name in a link (a stray % in it is fine). */
function linkName(u) {
  const name = u.pathname.split('/').pop() || u.host;
  try { return decodeURIComponent(name); } catch { return name; }
}

async function resolveUrl(url) {
  try {
    const u = new URL(url.trim());
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links are supported');
    if (DIRECT_MEDIA.test(u.pathname)) {
      return { ok: true, url: u.href, title: linkName(u), live: false };
    }
    const bin = await ensureYtDlp();
    // Playlists (and albums/sets on other sites): hand back the list; each
    // entry is looked up when its turn comes.
    const pl = playlistOf(u);
    if (pl) {
      try {
        const list = await listPlaylist(bin, pl);
        if (list) return { ok: true, playlist: true, ...list };
      } catch { /* not a list after all: play it as one link */ }
    }
    try {
      return { ok: true, ...(await extract(bin, u.href)) };
    } catch (first) {
      // YouTube's "confirm you're not a bot": try the other ways in (no sign-in).
      if (isBotCheck(first.message) && isYouTube(u)) {
        for (const step of YT_BOT_STEPS) {
          setYtWorkaround(step);
          try { return { ok: true, ...(await extract(bin, u.href)) }; } catch { /* next way */ }
        }
        setYtWorkaround([]);
        try { await run(bin, ['-U'], 90000); } catch { /* ignore */ }
        try { return { ok: true, ...(await extract(bin, u.href)) }; } catch { /* still blocked */ }
        throw new Error('YouTube wants to check this connection isn’t a bot. Driftwave tried a few other ways in; please try again in a few minutes.');
      }
      // Blocked by a bot check: try again looking like Firefox.
      if (/client challenge/i.test(first.message) && !impersonateHosts.has(u.hostname.toLowerCase())) {
        impersonateHosts.add(u.hostname.toLowerCase());
        try { return { ok: true, ...(await extract(bin, u.href)) }; } catch { /* fall through */ }
      }
      // Sites change often; a fresh yt-dlp usually fixes it.
      try { await run(bin, ['-U'], 90000); } catch { /* ignore */ }
      try { return { ok: true, ...(await extract(bin, u.href)) }; } catch { throw first; }
    }
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

// ---------------------------------------------------------------- Link backup
/**
 * Last resort for links that refuse to stream (some sites lock their files to
 * their own player): let yt-dlp fetch a copy into a small cache, then play that.
 * Quick for short clips (TikTok, Instagram, X…). Keeps the 5 most recent.
 */
async function cacheLink(sender, pageUrl) {
  const send = (text) => { if (!sender.isDestroyed()) sender.send('cache-status', text); };
  try {
    const u = new URL(pageUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links');
    const bin = await ensureYtDlp();
    const dir = path.join(app.getPath('userData'), 'link-cache');
    fs.mkdirSync(dir, { recursive: true });
    const common = ['--no-playlist', '--no-warnings', '--newline', '--progress',
      '--progress-template', 'download:dl:%(progress._percent_str)s',
      '-P', dir, '-o', '%(id)s.%(ext)s', '--print', 'after_move:FILE:%(filepath)s'];
    const onProgress = (pct) => send(`Loading a copy… ${Math.round(pct)}%`);
    send('Loading a copy…');
    let file;
    try {
      file = await ytDownload(bin, [...common, '-f', 'b[vcodec^=avc]/b[vcodec^=h264]/b', u.href], onProgress);
    } catch (err) {
      if (!/format is not available/i.test(err.message)) throw err;
      const ff = await ensureFfmpeg(send);
      file = await ytDownload(bin, [...common, ...(ff ? ['--ffmpeg-location', ff] : []), '-f', 'bv*[height<=1080]+ba/b', '--merge-output-format', 'mp4', u.href], onProgress);
    }
    if (!file || !fs.existsSync(file)) throw new Error("Couldn't load a copy");
    const old = fs.readdirSync(dir).map((f) => path.join(dir, f)).filter((f) => f !== file && fs.statSync(f).isFile())
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(4);
    for (const f of old) fs.rmSync(f, { force: true });
    return { ok: true, url: pathToFileURL(file).href };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = { allowStreamsInVisualizer, blockNetworkFiles, cacheLink, dressStreamRequests, resolveUrl, subUrls };
