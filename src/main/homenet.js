'use strict';
// Keeps links and playlists away from the devices in your home (router, printer,
// cameras…). A website can hand out an address like http://192.168.1.1/…, or a
// name that leads there, and the player would call it from inside your network.
// Links to your own devices still work: ones you put in the link box yourself.
//  - the window's own requests: checkHome (links.js asks for every address)
//  - the stream relay: homeFetch
//  - yt-dlp, which follows pages by itself: a small local proxy that refuses them
const dns = require('dns');
const http = require('http');
const net = require('net');
const { session } = require('electron');
const { loadConfig, saveConfig } = require('./config');
const { HOME_BLOCKED, homeHost, isHomeAddress } = require('./util');

const known = () => { const k = loadConfig().homeHosts; return Array.isArray(k) ? k : []; };
/** Links you typed or pasted yourself: a device of your own among them may be used from now on. */
function trustHomeLinks(links) {
  if (!Array.isArray(links)) return;
  const old = known();
  const add = [...new Set(links.map(homeHost))].filter((h) => h && !old.includes(h));
  if (!add.length) return;
  try { saveConfig({ homeHosts: [...old, ...add].slice(-50) }); } catch { /* not saved: ask again next time */ }
}

const bare = (hostname) => hostname.replace(/^\[|\]$/g, '').toLowerCase();
const blocked = () => Object.assign(new Error(HOME_BLOCKED), { home: true });

const answers = new Map(); // host -> { at, home }
/** Does this address lead to a device on your own network that you haven't opened yourself? */
async function leadsHome(url) {
  let host;
  try { host = bare(new URL(url).hostname); } catch { return false; }
  if (known().includes(host)) return false;
  if (net.isIP(host)) return isHomeAddress(host);
  const had = answers.get(host);
  if (had && Date.now() - had.at < 60000) return had.home;
  let home = false;
  try { home = (await dns.promises.lookup(host, { all: true })).some((a) => isHomeAddress(a.address)); } catch { return false; } // no such name: it won't load either
  if (answers.size > 500) answers.clear();
  answers.set(host, { at: Date.now(), home });
  return home;
}
/** Throws for an address on your own network that you haven't opened yourself. */
async function checkHome(url) { if (await leadsHome(url)) throw blocked(); }

/** fetch() that checks every address it is sent on to. */
async function homeFetch(url, { headers = {}, signal } = {}) {
  let h = { ...headers };
  for (let hop = 0; hop < 10; hop++) {
    await checkHome(url);
    const res = await fetch(url, { headers: h, redirect: 'manual', signal });
    const to = [301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location');
    if (!to) return res;
    await res.body?.cancel();
    const next = new URL(to, url);
    // A cookie is for the site it came from only.
    if (next.origin !== new URL(url).origin) h = Object.fromEntries(Object.entries(h).filter(([k]) => !/^(cookie|authorization)$/i.test(k)));
    url = next.href;
  }
  throw new Error('Too many redirects');
}

// ---------------------------------------------------------------- The proxy for yt-dlp
/** Name lookup for the proxy's connections: checked and used in one go, so the answer can't change in between. */
function lookup(host, options, cb) {
  dns.lookup(host, options, (err, address, family) => {
    if (err) return cb(err);
    const all = Array.isArray(address) ? address : [{ address }];
    if (!known().includes(bare(host)) && all.some((a) => isHomeAddress(a.address))) return cb(blocked());
    cb(null, address, family);
  });
}
const refusedHost = (hostname) => { const h = bare(hostname); return !!net.isIP(h) && isHomeAddress(h) && !known().includes(h); };
const WHY = (err) => (err?.home ? `403 ${HOME_BLOCKED}` : '502 Bad Gateway');

let proxy = null;
function startProxy() {
  const key = require('crypto').randomBytes(16).toString('hex');
  const pass = `Basic ${Buffer.from(`driftwave:${key}`).toString('base64')}`; // no other program may use it
  const srv = http.createServer((req, res) => { // plain http
    const fail = (err) => {
      if (res.headersSent) return res.destroy();
      const [, code, text] = /^(\d+) (.*)$/.exec(WHY(err));
      res.writeHead(+code, text, { connection: 'close' });
      res.end();
    };
    if (req.headers['proxy-authorization'] !== pass) { res.writeHead(407, { 'proxy-authenticate': 'Basic' }); return res.end(); }
    let u;
    try { u = new URL(req.url); } catch { return fail(); }
    if (u.protocol !== 'http:') return fail();
    if (refusedHost(u.hostname)) return fail(blocked());
    const headers = { ...req.headers };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];
    const up = http.request({ host: bare(u.hostname), port: u.port || 80, path: u.pathname + u.search, method: req.method, headers, lookup }, (r) => {
      res.writeHead(r.statusCode, r.statusMessage, r.rawHeaders);
      r.on('error', () => res.destroy()).pipe(res);
    });
    up.on('error', fail);
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  srv.on('connect', (req, client, head) => { // https
    client.on('error', () => client.destroy());
    const fail = (err) => client.end(`HTTP/1.1 ${WHY(err)}\r\nConnection: close\r\n\r\n`);
    if (req.headers['proxy-authorization'] !== pass) return client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic\r\nConnection: close\r\n\r\n');
    let u;
    try { u = new URL(`http://${req.url}`); } catch { return fail(); }
    if (refusedHost(u.hostname)) return fail(blocked());
    let open = false;
    const up = net.connect({ host: bare(u.hostname), port: +u.port || 80, lookup }, () => {
      open = true;
      client.write('HTTP/1.1 200 Connection established\r\n\r\n');
      if (head.length) up.write(head);
      up.pipe(client).pipe(up);
    });
    up.on('error', (err) => (open ? client.destroy() : fail(err)));
    up.on('close', () => client.destroy());
    client.on('close', () => up.destroy());
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { srv.unref(); resolve(`http://driftwave:${key}@127.0.0.1:${srv.address().port}`); });
  });
}
/** Is a proxy set for all programs on this computer (environment variables)? */
const ownProxy = () => ['http_proxy', 'https_proxy', 'all_proxy'].some((k) => process.env[k] || process.env[k.toUpperCase()]);
/**
 * What yt-dlp needs to go through that proxy. Not on a computer that already uses
 * a proxy of its own (yt-dlp has to use that one to get out at all).
 */
async function guardArgs(url) {
  if (ownProxy()) return [];
  try {
    if ((await session.defaultSession.resolveProxy(url)) !== 'DIRECT') return [];
    proxy ??= startProxy().catch((err) => { proxy = null; throw err; });
    return ['--proxy', await proxy];
  } catch { return []; }
}

module.exports = { checkHome, guardArgs, homeFetch, leadsHome, ownProxy, startProxy, trustHomeLinks };
