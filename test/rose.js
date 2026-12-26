#!/usr/bin/env node
'use strict';
// Wind-rose 12 h / 24 h windows from station observations.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
function fail(msg) { console.error('FAIL:', msg); process.exitCode = 1; }
function ok(msg) { console.log('ok:', msg); }

function loadRose() {
  const src = fs.readFileSync(path.join(ROOT, 'rose.js'), 'utf8');
  const store = {};
  const ctx = {
    window: {},
    document: {
      getElementById() { return null; },
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; }
    },
    localStorage: {
      getItem(k) { return store[k] || null; },
      setItem(k, v) { store[k] = String(v); }
    },
    setTimeout() { return 0; },
    setInterval() { return 0; },
    fetch() { return Promise.reject(new Error('offline')); },
    Date, Math, JSON, console, Promise, Set, Map, Intl
  };
  ctx.window = ctx;
  ctx.window.WX = {};
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx, {filename: 'rose.js'});
  if (!ctx.LPRose) throw new Error('LPRose helpers were not published');
  return ctx.LPRose;
}

const R = loadRose();
const now = Date.parse('2026-12-26T16:00:00Z');
const h = 36e5;
const pts = [];
for (let i = 0; i < 40; i++) pts.push({t: now - i * 0.5 * h, mph: 8, dir: 270});
pts.push({t: now - 13 * h, mph: 12, dir: 180});
pts.push({t: now - 18 * h, mph: 6, dir: 90});
pts.push({t: now - 30 * h, mph: 20, dir: 0});
pts.push({t: now - 8 * 24 * h, mph: 15, dir: 45});

const bins = R.binPoints(pts, now);
if (bins.d12h.n !== 25) fail(`12 h count ${bins.d12h.n}, expected 25 samples in the last 12 h`);
else ok('12 h rose keeps only the last 12 hours');
if (bins.d24h.n !== 42) fail(`24 h count ${bins.d24h.n}, expected 42`);
else ok('24 h rose keeps the last 24 hours');
if (!(bins.d7.n > bins.d24h.n)) fail(`7 day count ${bins.d7.n} should exceed 24 h ${bins.d24h.n}`);
else ok('7 day rose includes older observations than 24 h');
if (!(bins.d30.n > bins.d7.n)) fail(`30 day count ${bins.d30.n} should exceed 7 day ${bins.d7.n}`);
else ok('30 day rose includes the oldest sample');

const sparse = R.binPoints([{t: now - h, mph: 5, dir: 10}, {t: now - 2 * h, mph: 4, dir: 20}], now);
if (!(sparse.d12h.n < R.MIN_N)) fail(`sparse 12 h still had ${sparse.d12h.n} samples`);
else ok('fewer than 6 samples is treated as sparse');

if (R.binKey('12h') !== 'd12h' || R.binKey('24h') !== 'd24h' || R.binKey('7') !== 'd7' || R.binKey('30') !== 'd30') {
  fail('rose span keys drifted');
} else ok('rose span keys cover 12 h, 24 h, 7 day, 30 day');

if (process.exitCode) {
  console.error('rose tests failed');
  process.exit(1);
}
console.log('rose tests passed');
