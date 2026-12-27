#!/usr/bin/env node
'use strict';
// Scoring, bias notes, and interval windows for the Lake Placid accuracy page.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
function fail(msg) { console.error('FAIL:', msg); process.exitCode = 1; }
function ok(msg) { console.log('ok:', msg); }
function near(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 1e-6 : eps); }

function loadAccuracy() {
  const src = fs.readFileSync(path.join(ROOT, 'accuracy.js'), 'utf8');
  const store = {};
  const ctx = {
    window: {},
    document: {
      readyState: 'complete',
      getElementById() { return null; },
      addEventListener() {},
      querySelector() { return null; }
    },
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem(k, v) { store[k] = String(v); },
      removeItem(k) { delete store[k]; }
    },
    setTimeout() { return 0; },
    fetch() { return Promise.reject(new Error('offline')); },
    Date, Math, JSON, console, Promise, Set, Map, Intl, URL
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx, {filename: 'accuracy.js'});
  if (!ctx.LPAccuracy) throw new Error('LPAccuracy helpers were not published');
  return ctx.LPAccuracy;
}

function fc(over) {
  return Object.assign({
    captured_at: '2026-12-20T12:00:00Z',
    wind_gust_max_mph: 20, wind_avg_mph: 8,
    precip_in: 0.20, snow_in: 2.0,
    temp_high_f: 28, temp_low_f: 14
  }, over);
}
function meas(over) {
  return Object.assign({
    complete: true, updated_at: '2026-12-20T23:50:00Z', obs_count: 288,
    wind_gust_max_mph: 20, wind_avg_mph: 8,
    precip_in: 0.20, snow_depth_start_in: 0, snow_depth_max_in: 2.0, snow_gain_in: 2.0,
    temp_high_f: 28, temp_low_f: 14
  }, over);
}
function day(date, forecast, measured, extra) {
  return Object.assign({
    date,
    forecasts: forecast ? {'24h': forecast, '48h': extra && extra.fc48 ? extra.fc48 : forecast} : {},
    measured
  }, extra && extra.day);
}

function checkPerfect(A) {
  const s = A.scoreDay(fc(), meas());
  if (!s || !near(s.overall, 100) || !near(s.wind, 100) || !near(s.precip, 100) || !near(s.temp, 100)) {
    fail(`perfect day ${JSON.stringify(s)}`);
  } else ok('perfect forecast scores 100');
}

function checkWindMath(A) {
  // 10 mph gust miss → gust score 50; average exact → 100; wind = 0.65*50 + 0.35*100 = 67.5
  const s = A.scoreDay(fc({wind_gust_max_mph: 10}), meas({wind_gust_max_mph: 20}));
  if (!s || !near(s.wind, 67.5, 1e-9)) fail(`wind weighted score ${s && s.wind}`);
  else ok('wind score weights gust 65% and average 35%');
  if (!near(A.errScore(20, 20), 0) || !near(A.errScore(0, 20), 100)) fail('errScore endpoints');
  else ok('error of 20 mph gust zeros that component');
}

function checkPrecipHit(A) {
  const miss = A.scoreDay(fc({precip_in: 0, snow_in: 0}), meas({precip_in: 0.40, snow_gain_in: 0, snow_depth_max_in: 0}));
  if (!miss || miss.hit) fail('dry forecast on a wet day should miss wet/dry');
  else ok('wet/dry miss is detected');
  const dry = A.scoreDay(fc({precip_in: 0, snow_in: 0}), meas({precip_in: 0, snow_gain_in: 0, snow_depth_max_in: 0}));
  if (!dry || !dry.hit || !near(dry.precip, 100)) fail(`dry hit ${JSON.stringify(dry)}`);
  else ok('matching dry day keeps precip at 100');
}

function checkTempMath(A) {
  // high 5°F warm → 50; low exact → 100; temp = 75
  const s = A.scoreDay(fc({temp_high_f: 33}), meas({temp_high_f: 28}));
  if (!s || !near(s.temp, 75, 1e-9) || !near(s.hiErr, 5)) fail(`temp score ${JSON.stringify(s)}`);
  else ok('temp score averages high and low error');
}

function checkIncomplete(A) {
  if (A.scoreDay(fc(), meas({complete: false})) != null) fail('incomplete measured day was scored');
  else ok('incomplete measured days are not scored');
  const log = {days: {
    '2026-12-20': day('2026-12-20', fc(), meas()),
    '2026-12-21': day('2026-12-21', fc(), meas({complete: false})),
    '2026-12-22': {date: '2026-12-22', forecasts: {}, measured: meas()}
  }};
  const scored = A.scoredDays(log, '24h', 'all', '2026-12-22');
  if (scored.length !== 1 || scored[0].date !== '2026-12-20') fail(`scored filter ${scored.map(x => x.date)}`);
  else ok('only complete days with the selected lead are scored');
  if (A.dayStatus(log.days['2026-12-21'], '24h') !== 'progress') fail('in-progress status');
  else ok('in-progress days stay visible as unscored');
  if (A.dayStatus(log.days['2026-12-22'], '24h') !== 'no-lead') fail('missing lead status');
  else ok('complete days without the lead stay unscored');
}

function checkBias(A) {
  const rows = [
    A.scoreDay(fc({wind_gust_max_mph: 17, temp_high_f: 30, snow_in: 1.0}), meas({wind_gust_max_mph: 20, temp_high_f: 28, snow_gain_in: 2.4, snow_depth_max_in: 2.4})),
    A.scoreDay(fc({wind_gust_max_mph: 17, temp_high_f: 30, snow_in: 1.0}), meas({wind_gust_max_mph: 20, temp_high_f: 28, snow_gain_in: 2.4, snow_depth_max_in: 2.4}))
  ];
  if (A.biasWind(rows) !== 'Gusts avg 3 mph low') fail(`wind bias ${A.biasWind(rows)}`);
  else ok('wind bias reports gusts low');
  if (A.biasTemp(rows) !== 'Highs avg 2°F warm') fail(`temp bias ${A.biasTemp(rows)}`);
  else ok('temp bias reports highs warm');
  if (A.biasPrecip(rows) !== 'Snow avg 1.4 in low') fail(`precip bias ${A.biasPrecip(rows)}`);
  else ok('precip bias reports snow low');
  const on = [A.scoreDay(fc(), meas())];
  if (A.biasWind(on) !== 'On target' || A.biasTemp(on) !== 'On target' || A.biasPrecip(on) !== 'On target') {
    fail(`on-target bias ${A.biasWind(on)} / ${A.biasPrecip(on)} / ${A.biasTemp(on)}`);
  } else ok('near-zero bias reads On target');
}

function checkIntervals(A) {
  const today = '2026-12-27';
  if (!A.inInterval('2026-12-21', '7', today) || A.inInterval('2026-12-20', '7', today)) fail('7 d window');
  else ok('7 d window keeps the last 7 calendar days');
  if (!A.inInterval('2026-11-28', '30', today) || A.inInterval('2026-11-27', '30', today)) fail('30 d window');
  else ok('30 d window keeps the last 30 calendar days');
  if (A.seasonStart(today) !== '2026-11-01' || A.seasonEnd(today) !== '2027-04-30') fail(`season ${A.seasonStart(today)} ${A.seasonEnd(today)}`);
  else ok('season is the Nov 1–Apr 30 ski season');
  if (!A.inInterval('2026-11-01', 'season', today) || A.inInterval('2026-10-31', 'season', today)) fail('season membership');
  else ok('season excludes days before Nov 1');
  if (A.seasonStart('2027-02-10') !== '2026-11-01') fail('winter season start');
  else ok('January–April stay in the season that began the prior November');
  if (A.seasonStart('2027-07-04') !== '2026-11-01' || A.inInterval('2027-05-01', 'season', '2027-07-04')) fail('offseason');
  else ok('May–October use the most recent completed ski season');

  const days = {};
  ['2026-10-31', '2026-11-15', '2026-12-10', '2026-12-21', '2026-12-27'].forEach(d => {
    days[d] = day(d, fc(), meas());
  });
  const log = {timezone: 'America/New_York', days};
  const n7 = A.scoredDays(log, '24h', '7', today).length;
  const n30 = A.scoredDays(log, '24h', '30', today).length;
  const nSeason = A.scoredDays(log, '24h', 'season', today).length;
  const nAll = A.scoredDays(log, '24h', 'all', today).length;
  if (n7 !== 2) fail(`7 d scored count ${n7}`);
  else ok('7 d scored count is 2');
  if (n30 !== 3) fail(`30 d scored count ${n30}`);
  else ok('30 d scored count is 3');
  if (nSeason !== 4) fail(`season scored count ${nSeason}`);
  else ok('season scored count is 4');
  if (nAll !== 5) fail(`all scored count ${nAll}`);
  else ok('all scored count is 5');
}

function checkLeadAndRolling(A) {
  const log = {days: {}};
  for (let i = 0; i < 8; i++) {
    const date = A.addDays('2026-12-20', i);
    log.days[date] = day(date, fc({temp_high_f: 28}), meas({temp_high_f: 28}), {fc48: fc({temp_high_f: 38})});
  }
  const s24 = A.summarize(log, '24h', 'all', '2026-12-27');
  const s48 = A.summarize(log, '48h', 'all', '2026-12-27');
  if (!(s24.overall > s48.overall)) fail(`48 h should score worse ${s24.overall} vs ${s48.overall}`);
  else ok('48 h lead uses the 48 h forecast');
  const roll = A.rollingAccuracy(log, '24h', 'all', '2026-12-27');
  if (roll.length !== 8) fail(`rolling length ${roll.length}`);
  else ok('rolling series has one point per scored day');
  if (roll[0].n !== 1 || roll[6].n !== 7 || roll[7].n !== 7) fail(`rolling window sizes ${roll.map(x => x.n)}`);
  else ok('rolling accuracy uses up to 7 scored days');
}

function checkExample(A) {
  const log = A.exampleLog('2026-12-27');
  const days = A.listDays(log);
  if (days.length < 40) fail(`example days ${days.length}`);
  else ok('example log has a full preview window');
  const scored = A.scoredDays(log, '24h', '30', '2026-12-27');
  if (scored.length < 20) fail(`example scored ${scored.length}`);
  else ok('example 30 d window has enough scored days for charts');
  const today = log.days['2026-12-27'];
  if (!today || today.measured.complete) fail('example today should still be in progress');
  else ok('example keeps today in progress');
  const sum = A.summarize(log, '24h', '30', '2026-12-27');
  if (!(sum.overall > 0 && sum.overall <= 100)) fail(`example score ${sum.overall}`);
  else ok('example summary produces a 0–100 score');
}

function checkCsv(A) {
  const log = {days: {'2026-12-20': day('2026-12-20', fc(), meas())}};
  const csv = A.toCsv(log, '24h', 'all', '2026-12-20');
  if (!/^date,lead,status/.test(csv) || csv.indexOf('2026-12-20,24h,scored') < 0) fail(`csv ${csv}`);
  else ok('CSV includes scored daily rows');
}

const A = loadAccuracy();
checkPerfect(A);
checkWindMath(A);
checkPrecipHit(A);
checkTempMath(A);
checkIncomplete(A);
checkBias(A);
checkIntervals(A);
checkLeadAndRolling(A);
checkExample(A);
checkCsv(A);
if (process.exitCode) {
  console.error('accuracy tests failed');
  process.exit(1);
}
console.log('accuracy tests passed');
