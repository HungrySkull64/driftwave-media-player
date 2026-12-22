'use strict';
// Unit tests for noticing when the visuals strain the computer. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeStrainWatch, strainIsOurs, strainIsHeavy } = require('../src/app/strain');

const run = (w, ms, seconds) => { for (let t = 0; t < seconds * 1000; t += ms) w.frame(ms); };

test('strain needs a good while of slow frames, not a hiccup', () => {
  const w = makeStrainWatch();
  run(w, 16.7, 30);
  assert.ok(!w.slow(60), 'smooth');
  run(w, 50, 4);
  assert.ok(!w.slow(60), 'a four-second hiccup');
  run(w, 50, 14);
  assert.ok(w.slow(60), 'slow for most of 16 seconds');
  w.restart();
  assert.ok(!w.slow(60), 'forgotten after a restart');
});

test('strain compares with what the screen can show', () => {
  const at30 = makeStrainWatch();
  run(at30, 33.3, 30);
  assert.ok(!at30.slow(30), 'a 30 Hz screen at full speed');
  assert.ok(at30.slow(60));
  const at60 = makeStrainWatch();
  run(at60, 16.7, 30);
  assert.ok(!at60.slow(144), '60 pictures a second is fine on any screen');
});

test('repeated freezes count, waking from sleep does not', () => {
  const w = makeStrainWatch();
  for (let i = 0; i < 60; i++) { run(w, 10, 0.4); w.frame(150); }
  assert.ok(w.slow(60));
  w.frame(60000);
  assert.ok(!w.slow(60));
});

test('only offered when Driftwave is the cause', () => {
  const load = (o) => ({ total: 0.8, ours: 0.1, freeMem: 0.5, ...o });
  assert.ok(!strainIsOurs(load({ total: 0.95 }), 20), 'another program is hogging the processor');
  assert.ok(strainIsOurs(load({ total: 0.9, ours: 0.6 }), 5), 'Driftwave is');
  assert.ok(strainIsOurs(load({ total: 0.2 }), 2), 'idle processor: the graphics card is the limit');
  assert.ok(strainIsOurs(load({ total: 0.65, ours: 0.2, freeMem: 0.05 }), 2), 'out of memory');
  assert.ok(!strainIsOurs(load({ total: 0.65, ours: 0.2 }), 2));
  assert.ok(strainIsHeavy(load({ ours: 0.6 })));
  assert.ok(!strainIsHeavy(load({ ours: 0.3 })));
});
