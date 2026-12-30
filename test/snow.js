#!/usr/bin/env node
'use strict';
// Storm grouping, cumulative snow, daily totals, and banner copy.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
function fail(msg) { console.error('FAIL:', msg); process.exitCode = 1; }
function ok(msg) { console.log('ok:', msg); }
function near(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 1e-6 : eps); }

function loadHelpers() {
  const src = fs.readFileSync(path.join(ROOT, 'forecast.js'), 'utf8');
  const store = {};
  const ctx = {
    window: {},
    document: {
      getElementById() { return null; },
      addEventListener() {},
      querySelector() { return null; }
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
  vm.runInNewContext(src, ctx, {filename: 'forecast.js'});
  if (!ctx.LPPrecip) throw new Error('LPPrecip helpers were not published');
  return ctx.LPPrecip;
}

function block(t, hrs, inches) {
  return {t, hrs, ms: hrs * 36e5, mm: inches * 25.4};
}

function checkStorms(P) {
  const h = 36e5;
  const t0 = Date.parse('2026-12-28T05:00:00Z'); // midnight ET
  const one = {
    snow: [
      block(t0 + 6 * h, 6, 2),
      block(t0 + 12 * h, 6, 4),
      block(t0 + 18 * h, 6, 6),
      block(t0 + 24 * h, 6, 4)
    ],
    qpf: []
  };
  const storms = P.snowStorms(one, t0, t0 + 48 * h);
  if (storms.length !== 1) fail(`contiguous snow split into ${storms.length} storms`);
  else ok('contiguous 6 h snow stays one storm');
  if (!near(storms[0].snow, 16, 1e-6)) fail(`storm total ${storms[0] && storms[0].snow}`);
  else ok('one storm totals 16 inches');

  const gapped = {
    snow: [
      block(t0, 6, 3),
      block(t0 + 6 * h, 6, 0),
      block(t0 + 12 * h, 6, 0),
      block(t0 + 18 * h, 6, 2.2)
    ],
    qpf: []
  };
  const split = P.snowStorms(gapped, t0, t0 + 30 * h);
  if (split.length !== 2) fail(`12 h dry gap produced ${split.length} storms`);
  else ok('a 12 h gap under 0.1" splits storms');

  const shortGap = {
    snow: [
      block(t0, 6, 3),
      block(t0 + 6 * h, 6, 0),
      block(t0 + 12 * h, 6, 2)
    ],
    qpf: []
  };
  const joined = P.snowStorms(shortGap, t0, t0 + 24 * h);
  if (joined.length !== 1) fail(`6 h dry gap split into ${joined.length} storms`);
  else ok('a gap shorter than 12 h keeps one storm');

  const picked = P.pickStorms(split);
  if (!picked.primary || !near(picked.primary.snow, 3, 1e-6)) fail(`primary storm ${JSON.stringify(picked.primary)}`);
  else ok('biggest storm is primary');
  if (!picked.second || !near(picked.second.snow, 2.2, 1e-6)) fail(`second storm ${JSON.stringify(picked.second)}`);
  else ok('second storm is kept when it is at least 0.5"');
}

function checkCumulative(P) {
  const h = 36e5;
  const t0 = Date.parse('2026-12-28T05:00:00Z');
  const fc = {
    snow: [block(t0, 6, 4), block(t0 + 6 * h, 6, 12)],
    qpf: []
  };
  const cum = P.snowCumulative(fc, t0, t0 + 12 * h);
  if (!cum.pts.length || cum.pts[0].v !== 0) fail(`cumulative did not start at 0: ${JSON.stringify(cum.pts[0])}`);
  else ok('cumulative snow starts at 0');
  if (!near(cum.total, 16, 1e-6)) fail(`cumulative total ${cum.total}`);
  else ok('cumulative snow ends at the storm total');
  const mid = cum.pts.find(p => p.t === t0 + 6 * h);
  if (!mid || !near(mid.v, 4, 1e-6)) fail(`cumulative midpoint ${JSON.stringify(mid)}`);
  else ok('cumulative snow climbs through the first block');
}

function checkDaily(P) {
  const h = 36e5;
  // Sunday 00:00 ET = 2026-12-27T05:00:00Z
  const sun = Date.parse('2026-12-27T05:00:00Z');
  const fc = {
    snow: [
      block(sun + 18 * h, 6, 4),
      block(sun + 24 * h, 6, 6),
      block(sun + 30 * h, 6, 5),
      block(sun + 42 * h, 6, 1)
    ],
    qpf: [],
    daily: [
      {name: 'Sunday Night', startTime: '2026-12-27T18:00:00-05:00', endTime: '2026-12-28T06:00:00-05:00', isDaytime: false},
      {name: 'Monday', startTime: '2026-12-28T06:00:00-05:00', endTime: '2026-12-28T18:00:00-05:00', isDaytime: true},
      {name: 'Monday Night', startTime: '2026-12-28T18:00:00-05:00', endTime: '2026-12-29T06:00:00-05:00', isDaytime: false}
    ]
  };
  const days = P.snowDayTotals(fc, sun, sun + 48 * h);
  const sunRow = days.find(d => /^Sun /.test(d.label));
  const monRow = days.find(d => /^Mon /.test(d.label));
  if (!sunRow || !near(sunRow.snow, 4, 1e-6)) fail(`Sunday total ${JSON.stringify(sunRow)}`);
  else ok('Sunday daily snow is 4"');
  if (!monRow || !near(monRow.snow, 12, 1e-6)) fail(`Monday total ${JSON.stringify(monRow)}`);
  else ok('Monday daily snow is 12"');
  if (days.some(d => d.snow < 0.5)) fail('daily totals included a day under 0.5"');
  else ok('daily totals hide days under 0.5"');

  const halves = P.snowHalfTotals(fc, sun + 18 * h);
  if (!halves.length) fail('48 h half-day totals were empty');
  else ok('48 h view builds per-12 h snow totals');

  const storms = P.snowStorms(fc, sun, sun + 48 * h);
  const win = P.stormWindow(fc, storms[0]);
  if (win !== 'Sun night – Mon night') fail(`storm window ${JSON.stringify(win)}`);
  else ok('storm window uses NWS period names');

  const banner = P.snowBannerModel(fc, sun);
  if (!banner || banner.amount !== '❄️ 16" snow') fail(`banner amount ${banner && banner.amount}`);
  else ok('banner shows a 16" snow headline');
  if (!banner || banner.window !== 'Sun night – Mon night') fail(`banner window ${banner && banner.window}`);
  else ok('banner window is Sun night – Mon night');

  const quiet = P.snowBannerModel({snow: [block(sun, 6, 1.2)], qpf: [], daily: []}, sun);
  if (quiet) fail('banner showed under 2"');
  else ok('banner hides when 8-day snow is under 2"');
}

function checkDepth(P) {
  const inches = P.snowMetersToIn(0.49);
  if (!near(inches, 19.2913, 0.01)) fail(`0.49 m converted to ${inches} in`);
  else ok('GeoJSON 0.49 m snow depth is 19.3 in');
  if (P.snowMetersToIn(null) != null) fail('null depth should stay unavailable');
  else ok('missing snow depth stays unavailable');
  if (P.fmtDepthIn(19.2913) !== '19.3"') fail(`depth format ${P.fmtDepthIn(19.2913)}`);
  else ok('depth labels keep one decimal');

  const header = P.snowGroundHeader(19.2913, 0.4, 0, '8 days');
  if (header !== 'On the ground 19.3" · +0.4" new in 8 days') fail(`ground header ${JSON.stringify(header)}`);
  else ok('header leads with depth on the ground, then new snow');
  const dry = P.snowGroundHeader(19.2913, 0, 0, '8 days');
  if (dry !== 'On the ground 19.3"') fail(`dry ground header ${JSON.stringify(dry)}`);
  else ok('header falls back to depth alone when no new snow is forecast');

  const h = 36e5;
  const t0 = Date.parse('2026-12-28T05:00:00Z');
  const fc = {snow: [block(t0, 6, 0.4)], qpf: []};
  const cum = P.snowDepthCumulative(fc, t0, t0 + 6 * h, 19.3);
  if (!cum.pts.length || !near(cum.pts[0].v, 19.3, 1e-6)) fail(`depth cumulative start ${JSON.stringify(cum.pts[0])}`);
  else ok('projected snow-on-ground line starts at the measured depth');
  if (!near(cum.total, 19.7, 1e-6) || !near(cum.added, 0.4, 1e-6)) fail(`depth cumulative end ${JSON.stringify(cum)}`);
  else ok('projected depth adds forecast new snow on top of the ground total');

  const hourly = P.hourlySnowDepth([
    {t: t0 + 5 * 60e3, v: 19.1},
    {t: t0 + 50 * 60e3, v: 19.2},
    {t: t0 + h + 10 * 60e3, v: 19.3}
  ]);
  if (hourly.length !== 2) fail(`hourly samples ${hourly.length}`);
  else ok('snow depth history is sampled hourly');
  if (!near(hourly[0].v, 19.2, 1e-6) || !near(hourly[1].v, 19.3, 1e-6)) fail(`hourly values ${JSON.stringify(hourly)}`);
  else ok('each hour keeps the last snow-depth reading');

  const banner = P.snowBannerModel({snow: [block(t0, 6, 4), block(t0 + 6 * h, 6, 12)], qpf: [], daily: []}, t0);
  if (!banner || banner.amount !== '❄️ 16" snow') fail(`banner still uses new snow ${banner && banner.amount}`);
  else ok('storm banner still reports the new-snow total');
}

const P = loadHelpers();
checkStorms(P);
checkCumulative(P);
checkDaily(P);
checkDepth(P);
if (process.exitCode) {
  console.error('snow tests failed');
  process.exit(1);
}
console.log('snow tests passed');
