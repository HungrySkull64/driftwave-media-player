'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HOME_BLOCKED, homeHost, isHomeAddress, whyLocked } = require('../src/main/util');

test('home addresses are told from internet ones', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '172.31.255.1', '169.254.169.254', '100.100.1.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fe80::1%eth0', 'fd12::1', '::ffff:192.168.1.1', '::ffff:7f00:1']) assert.equal(isHomeAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '100.128.0.1', '198.18.0.5', '2606:4700::1111', '::ffff:8.8.8.8', 'example.com', '']) assert.equal(isHomeAddress(ip), false, ip);
});
test('only links that plainly name a home device count as one', () => {
  assert.equal(homeHost('http://192.168.1.20:8096/song.mp3'), '192.168.1.20');
  assert.equal(homeHost('http://3232235777/'), '192.168.1.1');
  assert.equal(homeHost('http://[::1]/a.mp3'), '::1');
  assert.equal(homeHost('http://NAS.local/a.mp3'), 'nas.local');
  assert.equal(homeHost('http://localhost:8000/a.mp3'), 'localhost');
  for (const l of ['https://example.com/a.mp3', 'https://8.8.8.8/', 'file:///C:/a.mp3', 'nonsense', null]) assert.equal(homeHost(l), null, String(l));
});
test('a refused home address is explained', () => {
  for (const m of [HOME_BLOCKED, `Unable to connect to proxy: Tunnel connection failed: 403 ${HOME_BLOCKED}`, 'curl: (56) CONNECT tunnel failed, response 403']) assert.match(whyLocked(m, 'https://a.com/'), /home network/);
  assert.equal(whyLocked('HTTP Error 403: Forbidden', 'https://a.com/'), null);
});
