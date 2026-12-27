'use strict';
// Links: turning a page (YouTube, Twitch, Bandcamp…) into a playable stream, playlists, captions, the local stream relay.
const { app, net, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { endHelper, helperOptions, ytEnv, NODE_RUNTIME, YT_BOT_STEPS, isBotCheck, markDenoFailed, ensureFfmpeg, ensureYtDlp, impersonateFor, impersonateHosts, jsRuntimeFor, run, setYtWorkaround, updateAfterFailure, ytWorkaround } = require('./tools');
const { ytDownload } = require('./saving');
const { checkHome, guardArgs, homeFetch, leadsHome } = require('./homenet');
const { helperArgs, isYouTube, cleanYouTubeUrl, rangePiece, playlistOf, cookieHeader, webUrl, isProtectedSite, itemLink, protectedText, splitItem, whyLocked } = require('./util');
const { canListen } = require('./listen');
const { bestSound, cleanMaxRes, isLocked, readyAt, resOf, waysToPlay } = require('./streams');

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
 * Nor may it name a device in your home (see homenet.js).
 */
function blockNetworkFiles() {
  const own = pathToFileURL(path.join(__dirname, '..')).href;
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file://*/*', 'http://*/*', 'https://*/*'] }, (d, cb) => {
    if (!/^file:/i.test(d.url)) {
      if (relayPort && d.url.startsWith(`http://127.0.0.1:${relayPort}/`)) return cb({});
      leadsHome(d.url).then((home) => cb({ cancel: home }), () => cb({}));
      return;
    }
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
    // YouTube slows down requests for more than about 10 MB at a time (yt-dlp asks
    // in pieces for the same reason). The player asks for the next piece by itself.
    const range = Object.keys(headers).find((k) => k.toLowerCase() === 'range');
    if (range) headers[range] = rangePiece(headers[range]);
    headers.Origin = 'https://www.youtube.com';
    headers.Referer = 'https://www.youtube.com/';
    cb({ requestHeaders: headers });
  });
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
      if (r.pace) return await relaySlowly(r, req, res, ac.signal);
      // Ask for the file as it is: a compressed answer wouldn't match its stated length.
      const headers = { ...r.headers, 'Accept-Encoding': 'identity' };
      if (req.headers.range) headers.Range = req.headers.range;
      const up = await homeFetch(r.url, { headers, signal: ac.signal });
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
/**
 * Passes a file on in small pieces: the first part at full speed, the rest at
 * `r.pace` bytes a second. A piece is only asked for when it's due, so nothing
 * piles up along the way.
 */
const PIECE = 256e3, AT_ONCE = 600e3;
async function relaySlowly(r, req, res, signal) {
  const from = Date.now();
  const start = +(/^bytes=(\d+)-/.exec(req.headers.range || '')?.[1] || 0);
  let pos = start, end = Infinity;
  while (pos < end && !signal.aborted) {
    const early = ((pos - start - AT_ONCE) / r.pace) * 1000 - (Date.now() - from);
    if (early > 0) await new Promise((go) => setTimeout(go, early));
    if (signal.aborted) return;
    const size = pos === start ? PIECE * 2 : PIECE;
    const up = await homeFetch(r.url, { headers: { ...r.headers, 'Accept-Encoding': 'identity', Range: `bytes=${pos}-${pos + size - 1}` }, signal });
    const total = +(/\/(\d+)$/.exec(up.headers.get('content-range') || '')?.[1] || 0);
    if (up.status !== 206 || !total) throw new Error('No pieces here');
    if (end === Infinity) {
      end = total;
      res.writeHead(206, { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes', 'content-type': up.headers.get('content-type') || 'video/mp4',
        'content-length': end - start, 'content-range': `bytes ${start}-${end - 1}/${end}` });
    }
    for await (const chunk of up.body) { pos += chunk.length; res.write(chunk); }
  }
  res.end();
}
/**
 * The small picture shown after a skip (see quickPicture in streams.js). The window
 * would load it as fast as it can, at the cost of the sharp one, so it's slowed
 * down to a little more than it needs.
 */
function previewUrl(f, headers, cookies) {
  if (!f || !relayPort) return null;
  const youtube = /\.googlevideo\.com$/i.test(new URL(f.url).hostname);
  const h = { ...(headers || {}), ...(youtube ? { Origin: 'https://www.youtube.com', Referer: 'https://www.youtube.com/' } : {}) };
  const cookie = cookieHeader(cookies);
  if (cookie) h.Cookie = cookie;
  return addRelay({ url: f.url, headers: h, pace: Math.max(125e3, ((f.tbr || 0) * 1000 / 8) * 1.5) });
}
function addRelay(entry) {
  const id = require('crypto').randomBytes(8).toString('hex');
  relays.set(id, entry);
  if (relays.size > 50) relays.delete(relays.keys().next().value);
  return `http://127.0.0.1:${relayPort}/s/${id}/video`;
}
function viaProxy(url, headers, cookies) {
  if (!url || !relayPort || /\.m3u8(\?|$)/i.test(url) || !/^https?:/i.test(url)) return url;
  const cookie = cookieHeader(cookies);
  if (!cookie && !headers?.Referer) return url; // plain links play directly
  const h = { ...(headers || {}) };
  if (cookie) h.Cookie = cookie;
  return addRelay({ url, headers: h });
}

// ---------------------------------------------------------------- Choosing the streams
/** What the window needs to play a link: the best way, and what to fall back on. */
function playable(json, ways, wrap = (url) => url) {
  const [best, ...rest] = ways;
  const urlOf = (w) => (w ? wrap(w.url, w.sound || w.format) : null);
  // The backup is a single stream (separate files that refuse once would refuse again); the
  // simple file comes last.
  const backup = rest.find((w) => w.kind === 'master' || w.kind === 'variant');
  const safe = rest.find((w) => w.kind === 'file');
  const out = {
    title: json.title || '', live: !!json.is_live,
    url: urlOf(best), videoUrl: best.videoUrl ? wrap(best.videoUrl, best.format) : null,
    previewUrl: previewUrl(best.preview, best.preview?.http_headers || json.http_headers, best.preview?.cookies || json.cookies),
    fallbackUrl: urlOf(backup), safeUrl: urlOf(safe),
    res: best.res, safeRes: safe?.res || 0, readyAt: readyAt(json),
  };
  out.hlsUrls = [[best, out.url], [backup, out.fallbackUrl]].filter(([w]) => w && (w.kind === 'master' || w.kind === 'variant')).map(([, url]) => url);
  return out;
}

// One video, always: without '--playlist-items 1' a list's page would be read to its end, every video in full.
const askYtDlp = async (bin, url, args, timeout, item = 1) => JSON.parse(await run(bin, ['--no-playlist', '--playlist-items', String(item), '--no-warnings', ...args, '-J', url], timeout));

/**
 * YouTube doesn't always unlock its good streams, and then hands out one 360p
 * file without any error. So check what came back, and try the other ways.
 */
const bestRes = (json) => Math.max(0, ...(json.formats || []).filter((f) => f.url && f.vcodec && f.vcodec !== 'none').map(resOf));
let updatedForQuality = false;
async function youTubeInfo(bin, url) {
  const ask = async (runtime) => {
    const json = await askYtDlp(bin, url, [...runtime, ...ytWorkaround(url)], 90000);
    return Array.isArray(json.entries) ? json.entries.find(Boolean) || {} : json;
  };
  const runtime = await jsRuntimeFor(url);
  let json = await ask(runtime);
  const first = json;
  /** Ask again; keep the answer if it's sharper. */
  const better = async (again) => {
    try {
      const next = await again();
      if (bestRes(next) <= bestRes(json)) return false;
      json = next;
      return true;
    } catch { return false; } // keep what we have
  };
  if (!json.is_live && bestRes(json) < 480 && runtime !== NODE_RUNTIME && await better(() => ask(NODE_RUNTIME))) {
    console.warn('Deno could not unlock YouTube streams; using the built-in runtime from now on');
    markDenoFailed();
  }
  // A way around an earlier "are you a bot" check can be what's holding the quality back.
  const workaround = ytWorkaround(url);
  if (isLocked(json) && workaround.length) {
    setYtWorkaround([]);
    if (!await better(async () => ask(await jsRuntimeFor(url)))) setYtWorkaround(workaround);
  }
  // Usually YouTube changed something and yt-dlp has already caught up.
  if (isLocked(json) && !updatedForQuality) {
    updatedForQuality = true;
    await better(async () => { await run(bin, ['-U'], 90000); return ask(await jsRuntimeFor(url)); });
  }
  return { json, first };
}

async function extractYouTube(bin, url, maxRes) {
  const { json, first } = await youTubeInfo(bin, url);
  const title = json.title || url;
  const live = !!json.is_live;
  if (live) {
    const hls = (json.formats || []).filter((f) => webUrl(f.url) && /m3u8/.test(f.protocol || '') && f.vcodec !== 'none').sort((a, b) => resOf(b) - resOf(a))[0];
    if (hls) {
      rememberStreamHeaders(hls.http_headers);
      return { title, live, url: hls.acodec && hls.acodec !== 'none' ? hls.url : (webUrl(hls.manifest_url) || hls.url) };
    }
  }
  const subs = live ? [] : youTubeSubs(json);
  const origLang = json.language || null;
  const ways = waysToPlay(json, { maxRes, youtube: true });
  if (!ways.length) {
    const sound = bestSound((json.formats || []).filter((f) => webUrl(f.url) && /^https?$/.test(f.protocol || '')), json.language);
    if (!sound) throw new Error('YouTube gave no playable stream for this video');
    rememberStreamHeaders(sound.http_headers);
    return { title, live, url: sound.url, subs, origLang, readyAt: readyAt(json) };
  }
  rememberStreamHeaders(ways[0].format.http_headers || json.http_headers);
  const out = { ...playable(json, ways), title, subs, origLang: origLang || ways[0].sound?.language || null, limited: isLocked(json) };
  // The first answer's simple file is the most dependable one, if there were two.
  const firstFile = first !== json && waysToPlay(first, { maxRes, youtube: true }).find((w) => w.kind === 'file');
  if (firstFile && out.safeUrl) { out.safeUrl = firstFile.url; out.safeRes = firstFile.res; }
  return out;
}

/**
 * Every other site: the sharpest way it offers, whether that's one stream or two.
 * `{ list: true }` if the page turns out to hold several (an artist's page, a short
 * link to an album, a post with a few videos), which openList then reads.
 */
async function extractOther(bin, link, maxRes) {
  const { url, item } = splitItem(link);
  const args = await jsRuntimeFor(url);
  // Flat: a list only names its first song, instead of looking it up in full.
  let json = await askYtDlp(bin, url, item ? args : [...args, '--flat-playlist'], 60000, item || 1);
  if (!item && Array.isArray(json?.entries)) {
    if (json.playlist_count !== 1) return { list: true, title: json.title || '' };
    if (!json.entries[0]?.formats) json = await askYtDlp(bin, url, args);
  }
  while (json && !json.formats && Array.isArray(json.entries)) json = json.entries.find(Boolean);
  const formats = (json?.formats || []).filter((f) => webUrl(f.url));
  if (!formats.length) throw new Error('No playable stream found');
  const wrap = (u, f) => viaProxy(u, f.http_headers || json.http_headers, f.cookies || json.cookies);
  const ways = waysToPlay(json, { maxRes });
  if (ways.length) return { ...playable(json, ways, wrap), title: json.title || url };
  // Sound only (SoundCloud, Bandcamp…): yt-dlp lists the best last. Anything else is
  // handed over as it is; if it won't stream, the player loads a copy instead.
  const sound = formats.filter((f) => f.vcodec === 'none' && f.acodec !== 'none');
  const list = sound.length ? sound : formats;
  // SoundCloud gives only the first 30 seconds of some songs to people without a subscription.
  const preview = list.every((x) => /(^|_)preview(_|$)/i.test(x.format_id || ''));
  const f = list.filter((x) => /^m3u8/.test(x.protocol || '')).pop() || list[list.length - 1];
  const out = { title: json.title || url, live: !!json.is_live, preview, url: wrap(f.url, f) };
  if (SOUNDCLOUD_ID.test(url) && webUrl(json.webpage_url)) out.pageUrl = json.webpage_url; // the song's real page
  if (/^m3u8/.test(f.protocol || '')) out.hlsUrls = [out.url];
  return out;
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
// ---------------------------------------------------------------- Playlists
const LIST_MAX = 500, MIX_MAX = 100; // a mix never ends
const LIST_STALLED = 60000;          // ms without a word from the site
const LIST_ENTRY = '%(.{_type,id,title,url,webpage_url,ie_key,playlist,playlist_id,playlist_index})j';
const lists = new Map();             // the ones being read: id -> stop()
/**
 * Reads a playlist and hands its videos to the window as they come in (YouTube
 * gives them page by page), so the first can play while the rest load. Only
 * their names and links: streams are looked up when a video's turn comes.
 * Resolves at the end; `count` 0 means it's a single link after all. `known`: the
 * address doesn't look like a playlist's, but looking it up showed that it is.
 */
async function openList(sender, id, url, known = false) {
  let stopped = false, child = null, count = 0, title = '';
  const stop = () => { stopped = true; endHelper(child); };
  lists.set(id, stop);
  sender.once('destroyed', stop);
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links are supported');
    if (isProtectedSite(u)) throw new Error('This site is DRM protected');
    const pl = playlistOf(u) || (known ? { url: u.href } : null);
    if (!pl) return { ok: true, count: 0 };
    await checkHome(pl.url);
    const bin = await ensureYtDlp();
    if (stopped) return { ok: true, stopped, count };
    const max = pl.mix ? MIX_MAX : LIST_MAX;
    const seen = new Set();
    let given = 0;
    const read = (line) => {
      let e;
      try { e = JSON.parse(line); } catch { return null; }
      if (!e?.playlist_id && !e?.playlist) return null; // a single page, not a list
      title ||= e.playlist || '';
      given++;
      if (/^\[(private|deleted)/i.test(e.title || '')) return null;
      if (pl.mix && seen.has(e.id)) return null; // mixes repeat themselves
      seen.add(e.id);
      let link = e.url || '';
      if (!webUrl(link) && e.id && /youtube/i.test(e.ie_key || '')) link = `https://www.youtube.com/watch?v=${e.id}`;
      // Songs without a page of their own: `url` is then a stream that soon expires, or not an address at all.
      if (!/^url/.test(e._type || '') || !webUrl(link) || link === pl.url) link = itemLink(pl.url, e.playlist_index || given);
      return { title: e.title || '', url: link };
    };
    const guard = isYouTube(u) ? [] : await guardArgs(pl.url);
    const readAll = () => new Promise((resolve, reject) => {
      const p = child = spawn(bin, helperArgs(bin, ['--encoding', 'utf-8', '--flat-playlist', '--lazy-playlist', '--no-warnings', ...impersonateFor(pl.url), ...guard,
        '--playlist-end', String(max), '--print', LIST_ENTRY, pl.url]), { ...helperOptions(), env: ytEnv(bin) });
      let rest = '', err = '', late = false, timer;
      const watch = () => { clearTimeout(timer); timer = setTimeout(() => { late = true; endHelper(p); }, LIST_STALLED); };
      const take = (lines) => {
        const entries = lines.map(read).filter(Boolean);
        count += entries.length;
        if (entries.length && !stopped && !sender.isDestroyed()) sender.send('list-part', { id, title, entries });
      };
      watch();
      p.stdout.setEncoding('utf8');
      p.stdout.on('data', (d) => {
        watch();
        const lines = (rest + d).split(/\r?\n/);
        rest = lines.pop();
        take(lines);
      });
      p.stderr.on('data', (d) => { err += d; });
      p.on('error', (e) => { clearTimeout(timer); reject(e); });
      p.on('close', (code) => {
        clearTimeout(timer);
        if (rest) take([rest]);
        if (code === 0 || stopped || count) return resolve(); // keep what came through
        reject(new Error(late ? 'The site took too long to answer' : (err.trim().split('\n').pop() || 'No answer').replace(/^ERROR:\s*/, '').replace(/ \(caused by .*/, '').slice(0, 180)));
      });
    });
    try { await readAll(); } catch (first) {
      if (whyLocked(first.message, pl.url)) throw first;
      if (/client challenge/i.test(first.message)) impersonateHosts.add(u.hostname.toLowerCase());
      else await updateAfterFailure(bin);
      if (!stopped) try { await readAll(); } catch { throw first; }
    }
    return { ok: true, stopped, count, title, mix: !!pl.mix, more: given >= max };
  } catch (err) {
    const locked = whyLocked(err.message, url, canListen());
    return { ok: false, locked: !!locked, error: locked || err.message || String(err) };
  } finally {
    lists.delete(id);
    if (!sender.isDestroyed()) sender.removeListener('destroyed', stop);
  }
}
const closeList = (id) => lists.get(id)?.();
const closeLists = () => { for (const stop of lists.values()) stop(); };

// SoundCloud names only the first few songs of a set; the rest come as addresses like this one.
const SOUNDCLOUD_ID = /^https:\/\/api(?:-v2)?\.soundcloud\.com\/tracks\/(\d+)$/;
/** A YouTube or SoundCloud link's title, from the small public answer they give for embedding. */
async function linkTitle(url) {
  try {
    const u = new URL(url);
    const song = SOUNDCLOUD_ID.exec(u.href)?.[1];
    if (!song && !isYouTube(u)) return null;
    const ask = song ? `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(`https://api.soundcloud.com/tracks/${song}`)}`
      : `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(cleanYouTubeUrl(u).url)}`;
    const res = await net.fetch(ask, { signal: AbortSignal.timeout(10000) });
    let { title, author_name: by } = res.ok ? await res.json() : {};
    if (typeof title !== 'string') return null;
    if (song && by && title.endsWith(` by ${by}`)) title = title.slice(0, -` by ${by}`.length);
    return title.trim().slice(0, 300) || null;
  } catch { return null; }
}

async function extract(bin, url, maxRes) {
  const u = new URL(url);
  if (!isYouTube(u)) return extractOther(bin, url, maxRes);
  const { url: clean, start } = cleanYouTubeUrl(u);
  return { ...(await extractYouTube(bin, clean, maxRes)), start, pageUrl: clean };
}

/** The file name in a link (a stray % in it is fine). */
function linkName(u) {
  const name = u.pathname.split('/').pop() || u.host;
  try { return decodeURIComponent(name); } catch { return name; }
}

async function resolveUrl(url, sharpest) {
  const maxRes = cleanMaxRes(sharpest);
  try {
    const u = new URL(url.trim());
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links are supported');
    await checkHome(u.href);
    if (DIRECT_MEDIA.test(u.pathname)) {
      return { ok: true, maxRes, url: u.href, title: linkName(u), live: false, direct: true };
    }
    if (isProtectedSite(u)) return { ok: false, locked: true, error: protectedText(u.href, canListen()) };
    const bin = await ensureYtDlp();
    try {
      return { ok: true, maxRes, ...(await extract(bin, u.href, maxRes)) };
    } catch (first) {
      const locked = whyLocked(first.message, u.href, canListen());
      if (locked) return { ok: false, locked: true, error: locked }; // nothing to retry
      // YouTube's "confirm you're not a bot": try the other ways in (no sign-in).
      if (isBotCheck(first.message) && isYouTube(u)) {
        let low = null; // got in, but only to the 360p file: see if another way does better
        for (const step of YT_BOT_STEPS) {
          setYtWorkaround(step);
          try {
            const r = await extract(bin, u.href, maxRes);
            if (!r.limited) return { ok: true, maxRes, ...r };
            low ??= { r, step };
          } catch { /* next way */ }
        }
        if (low) { setYtWorkaround(low.step); return { ok: true, maxRes, ...low.r }; }
        setYtWorkaround([]);
        try { await run(bin, ['-U'], 90000); } catch { /* ignore */ }
        try { return { ok: true, maxRes, ...(await extract(bin, u.href, maxRes)) }; } catch { /* still blocked */ }
        throw new Error('YouTube wants to check this connection isn’t a bot. Driftwave tried a few other ways in; please try again in a few minutes.');
      }
      // Blocked by a bot check: try again looking like Firefox.
      if (/client challenge/i.test(first.message) && !impersonateHosts.has(u.hostname.toLowerCase())) {
        impersonateHosts.add(u.hostname.toLowerCase());
        try { return { ok: true, maxRes, ...(await extract(bin, u.href, maxRes)) }; } catch { /* fall through */ }
      }
      await updateAfterFailure(bin);
      try { return { ok: true, maxRes, ...(await extract(bin, u.href, maxRes)) }; } catch { throw first; }
    }
  } catch (err) {
    if (err.home) return { ok: false, locked: true, error: whyLocked(err.message, url) };
    return { ok: false, error: err.message || String(err) };
  }
}

// ---------------------------------------------------------------- Link backup
/**
 * Last resort for links that refuse to stream (some sites lock their files to
 * their own player): let yt-dlp fetch a copy into a small cache, then play that.
 * Quick for short clips (TikTok, Instagram, X…). Keeps the 5 most recent.
 */
// Codecs the player can always show go first (some sites also offer HEVC, which it often can't).
const SHOWS = "[vcodec~='^(avc|h264|vp0?9|av01)']";
const COPY_FORMAT = ['-f', `bv*${SHOWS}+ba/b${SHOWS}/bv*+ba/b`];
async function cacheLink(sender, pageUrl) {
  const send = (text) => { if (!sender.isDestroyed()) sender.send('cache-status', text); };
  try {
    const { url, item } = splitItem(pageUrl);
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links');
    await checkHome(url);
    const bin = await ensureYtDlp();
    const dir = path.join(app.getPath('userData'), 'link-cache');
    fs.mkdirSync(dir, { recursive: true });
    const common = ['--no-playlist', ...(item ? ['--playlist-items', String(item)] : []), '--no-warnings', '--newline', '--progress',
      '--progress-template', 'download:dl:%(progress._percent_str)s',
      '-P', dir, '-o', '%(id)s.%(ext)s', '--print', 'after_move:FILE:%(filepath)s'];
    const onProgress = (pct) => send(`Loading a copy… ${Math.round(pct)}%`);
    send('Loading a copy…');
    // Picture and sound are usually separate files, joined here. The ready-made
    // file with both is often only 360p.
    const ff = await ensureFfmpeg(send);
    const res = isYouTube(u) ? 720 : 1080; // YouTube videos can be hours long, and this waits for all of it
    const file = await ytDownload(bin, [...common, ...(ff ? ['--ffmpeg-location', ff] : []), ...COPY_FORMAT, '-S', `res:${res},vcodec:h264,acodec:aac`, '--merge-output-format', 'mp4', u.href], onProgress);
    if (!file || !fs.existsSync(file)) throw new Error("Couldn't load a copy");
    const old = fs.readdirSync(dir).map((f) => path.join(dir, f)).filter((f) => f !== file && fs.statSync(f).isFile())
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(4);
    for (const f of old) fs.rmSync(f, { force: true });
    return { ok: true, url: pathToFileURL(file).href };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = { allowStreamsInVisualizer, blockNetworkFiles, cacheLink, closeList, closeLists, dressStreamRequests, linkTitle, openList, previewUrl, resolveUrl, subUrls };
