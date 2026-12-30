#!/usr/bin/env node
'use strict';
// Rain/snow split and forecast-window totals for the precipitation amount strip.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {spawn} = require('child_process');
const http = require('http');
const net = require('net');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => fs.existsSync(p));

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

function checkSplit(P) {
  const rainOnly = P.splitRainSnow(0.40, 0);
  if (!near(rainOnly.rain, 0.40) || rainOnly.snow !== 0) fail(`rain-only split ${JSON.stringify(rainOnly)}`);
  else ok('rain-only block stays rain');

  const snow = P.splitRainSnow(0.25, 2.4);
  if (snow.rain > 0.02 || !near(snow.snow, 2.4, 1e-9)) fail(`10:1 snow block still has rain ${JSON.stringify(snow)}`);
  else ok('snowy ~10:1 block does not also count as rain');

  const powder = P.splitRainSnow(0.10, 2.0);
  if (powder.rain !== 0 || !near(powder.snow, 2.0)) fail(`high-ratio snow was not clamped ${JSON.stringify(powder)}`);
  else ok('rain leftover clamps at 0 when snow/QPF is high');

  const mixed = P.splitRainSnow(0.34, 0.10);
  if (!(mixed.rain > 0.25) || !near(mixed.snow, 0.10)) fail(`mixed block ${JSON.stringify(mixed)}`);
  else ok('mixed block keeps leftover rain and snow');

  const dry = P.splitRainSnow(0, 0);
  if (dry.rain !== 0 || dry.snow !== 0) fail(`dry split ${JSON.stringify(dry)}`);
  else ok('dry block is zero');
}

function checkTotals(P) {
  const h = 36e5;
  const t0 = Date.parse('2026-12-25T12:00:00Z');
  const fc = {
    qpf: [
      {t: t0, hrs: 6, ms: 6 * h, mm: 0.40 * 25.4},
      {t: t0 + 6 * h, hrs: 6, ms: 6 * h, mm: 0.25 * 25.4},
      {t: t0 + 12 * h, hrs: 6, ms: 6 * h, mm: 0}
    ],
    snow: [
      {t: t0, hrs: 6, ms: 6 * h, mm: 0.10 * 25.4},
      {t: t0 + 6 * h, hrs: 6, ms: 6 * h, mm: 2.4 * 25.4},
      {t: t0 + 12 * h, hrs: 6, ms: 6 * h, mm: 0}
    ]
  };
  const mixed = P.precipTotals(fc, t0, t0 + 6 * h);
  if (!(mixed.rain > 0.25) || !near(mixed.snow, 0.10, 1e-6)) fail(`mixed 6 h totals ${JSON.stringify(mixed)}`);
  else ok('mixed 6 h window totals leftover rain and snow');

  const snow = P.precipTotals(fc, t0 + 6 * h, t0 + 12 * h);
  if (snow.rain > 0.02 || !near(snow.snow, 2.4, 1e-6)) fail(`snow 6 h totals ${JSON.stringify(snow)}`);
  else ok('snow 6 h window totals snow without leftover rain');

  const half = P.precipTotals(fc, t0 + 6 * h, t0 + 9 * h);
  if (half.rain > 0.02 || !near(half.snow, 1.2, 1e-6)) fail(`half snow block totals ${JSON.stringify(half)}`);
  else ok('partial snow block is prorated');

  const all = P.precipTotals(fc, t0, t0 + 12 * h);
  if (!(all.rain > 0.25) || !near(all.snow, 2.5, 1e-6)) fail(`12 h totals ${JSON.stringify(all)}`);
  else ok('12 h totals add mixed rain and later snow');

  const label = P.fmtPrecipTotals(0.40, 3.5, 'Next 24 h');
  if (label !== 'Next 24 h: 0.40" rain · 3.5" snow') fail(`totals label ${JSON.stringify(label)}`);
  else ok('totals label hides nothing when both rain and snow are present');

  const snowOnly = P.fmtPrecipTotals(0, 3.5, 'Next 24 h');
  if (snowOnly !== 'Next 24 h: 3.5" snow') fail(`snow-only label ${JSON.stringify(snowOnly)}`);
  else ok('totals label hides a zero rain part');

  const rainOnly = P.fmtPrecipTotals(0.40, 0, '8 day');
  if (rainOnly !== '8 day: 0.40" rain') fail(`rain-only label ${JSON.stringify(rainOnly)}`);
  else ok('totals label hides a zero snow part');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const {port} = s.address();
      s.close(err => err ? reject(err) : resolve(port));
    });
    s.on('error', reject);
  });
}
function waitHttp(url, tries = 50) {
  return new Promise((resolve, reject) => {
    const tick = n => {
      http.get(url, res => { res.resume(); resolve(); }).on('error', () => {
        if (n <= 0) reject(new Error('timeout waiting for ' + url));
        else setTimeout(() => tick(n - 1), 100);
      });
    };
    tick(tries);
  });
}
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const {resolve, reject} = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  ready() {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', reject);
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, {resolve, reject});
      this.ws.send(JSON.stringify({id, method, params}));
    });
  }
  close() { try { this.ws.close(); } catch (e) {} }
}
async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
  return r.result.value;
}
async function waitFor(cdp, expression, timeout = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await evaluate(cdp, expression)) return;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('timeout waiting for ' + expression);
}
function serve() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let rel = decodeURIComponent((req.url || '/').split('?')[0]);
      if (rel.startsWith('/')) rel = rel.slice(1);
      if (!rel || rel.endsWith('/')) rel += 'index.html';
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        const ext = path.extname(file);
        const types = {'.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png'};
        res.writeHead(200, {'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store'});
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

async function checkPage(urlPath, name) {
  if (!CHROME) { fail('Chrome/Chromium not found'); return; }
  const server = await serve();
  const port = server.address().port;
  const dbg = await freePort();
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpw-precip-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    `--remote-debugging-port=${dbg}`, `--user-data-dir=${userDir}`,
    '--no-first-run', '--no-default-browser-check', 'about:blank'
  ], {stdio: ['ignore', 'pipe', 'pipe']});
  try {
    await waitHttp(`http://127.0.0.1:${dbg}/json/version`);
    const targets = await getJson(`http://127.0.0.1:${dbg}/json/list`);
    const page = targets.find(t => t.type === 'page') || targets[0];
    const cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {width: 390, height: 1800, deviceScaleFactor: 1, mobile: true});
    await cdp.send('Page.navigate', {url: `http://127.0.0.1:${port}${urlPath}`});
    await waitFor(cdp, `document.readyState === 'complete'`);
    await evaluate(cdp, `localStorage.clear()`);
    await cdp.send('Page.reload', {ignoreCache: true});
    await waitFor(cdp, `document.readyState === 'complete'`);
    await waitFor(cdp, `!!(window.LPForecast && document.querySelector('#chart svg.axis .nowline') && document.querySelector('#pchart'))`);
    if (name === 'lp') await waitFor(cdp, `!!(window.LPSnowNow && window.LPSnowNow.inches > 1 && /On the ground/.test(document.querySelector('#ptot')?.textContent || document.querySelector('#pchart')?.textContent || ''))`);

    const live = await evaluate(cdp, `(() => {
      const strip = document.querySelector('#pchart');
      const svg = strip && strip.querySelector('svg.axis');
      const empty = !!(strip && /No rain or snow forecast/.test(strip.textContent || ''));
      const tot = document.querySelector('#ptot')?.textContent || '';
      const nowT = document.querySelector('#chart svg.axis .nowline')?.getBoundingClientRect().x;
      const nowP = document.querySelector('#pchart svg.axis .nowline')?.getBoundingClientRect().x;
      const h = svg ? svg.getBoundingClientRect().height : 0;
      return {empty, tot, nowT, nowP, h, html: strip ? strip.innerHTML.slice(0, 180) : ''};
    })()`);
    if (!live.empty && live.nowP == null) fail(`${name}: precip strip missing now line`);
    else if (!live.empty && Math.abs(live.nowP - live.nowT) > 1) fail(`${name}: precip now line off by ${Math.abs(live.nowP - live.nowT)}`);
    else ok(`${name}: live strip is ${live.empty ? 'collapsed' : 'aligned with the temp now line'}`);
    const liveStorm = /Snow next/.test(live.tot);
    const liveGround = /On the ground/.test(live.tot);
    if (name === 'lp') {
      if (!live.empty && !liveGround) fail(`${name}: live header ${JSON.stringify(live.tot)}`);
      else if (!live.empty) ok(`${name}: live header leads with snow on the ground`);
      const depthCard = await evaluate(cdp, `document.querySelector('#snow')?.textContent || ''`);
      if (!/^\d/.test(depthCard) || parseFloat(depthCard) < 1) fail(`${name}: snow depth card ${JSON.stringify(depthCard)} looks like meters were treated as centimeters`);
      else ok(`${name}: current-conditions snow depth is ${depthCard}`);
    } else if (!live.empty && liveGround) {
      fail(`${name}: NYC strip should not show snow on the ground`);
    } else if (!live.empty) ok(`${name}: NYC header stays on forecast snow`);
    if (!live.empty && (liveStorm || liveGround) && (live.h < 110 || live.h > 190)) fail(`${name}: tall strip height ${live.h} px is outside 110-190`);
    else if (!live.empty && !liveStorm && !liveGround && (live.h < 50 || live.h > 90)) fail(`${name}: strip height ${live.h} px is outside 50-90`);
    else if (!live.empty) ok(`${name}: strip height ${live.h.toFixed(1)} px${liveGround ? ' (ground)' : liveStorm ? ' (storm)' : ''}`);

    await evaluate(cdp, `(() => {
      const fc = window.LPForecast;
      const now = LPAxis.range().now;
      const h = 36e5;
      fc.qpf = [];
      fc.snow = [];
      redrawForecastChart();
      return true;
    })()`);
    const empty = await evaluate(cdp, `document.querySelector('#pchart').textContent.trim()`);
    if (name === 'lp') {
      if (!/On the ground/.test(empty)) fail(`${name}: dry window hid measured depth ${JSON.stringify(empty.slice(0, 80))}`);
      else ok(`${name}: measured depth stays visible when no new snow is forecast`);
    } else if (empty !== 'No rain or snow forecast') fail(`${name}: empty strip ${JSON.stringify(empty)}`);
    else ok(`${name}: empty window collapses to one line`);

    await evaluate(cdp, `(() => {
      const fc = window.LPForecast;
      const now = LPAxis.range().now;
      const h = 36e5;
      const t0 = Math.floor(now / (6 * h)) * (6 * h);
      fc.qpf = [
        {t: t0, hrs: 6, ms: 6 * h, mm: 0.34 * 25.4},
        {t: t0 + 6 * h, hrs: 6, ms: 6 * h, mm: 0.25 * 25.4}
      ];
      fc.snow = [
        {t: t0, hrs: 6, ms: 6 * h, mm: 0.10 * 25.4},
        {t: t0 + 6 * h, hrs: 6, ms: 6 * h, mm: 2.4 * 25.4}
      ];
      redrawForecastChart();
      return true;
    })()`);
    await waitFor(cdp, `!!document.querySelector('#pchart svg.axis .nowline')`);
    const mocked = await evaluate(cdp, `(() => {
      const rain = document.querySelectorAll('#pchart rect.prbar').length;
      const snow = document.querySelectorAll('#pchart rect.psbar').length;
      const tot = document.querySelector('#ptot').textContent;
      const legend = document.querySelector('#plg').textContent.replace(/\\s+/g, ' ').trim();
      const how = document.querySelector('#pchart .phow')?.textContent || '';
      const cum = !!document.querySelector('#pchart polyline.pcline');
      const days = document.querySelector('#pdays')?.textContent || '';
      const h = document.querySelector('#pchart svg.axis')?.getBoundingClientRect().height || 0;
      return {rain, snow, tot, legend, how, cum, days, h};
    })()`);
    if (!(mocked.rain > 0 && mocked.snow > 0)) fail(`${name}: mocked mixed/snow bars rain=${mocked.rain} snow=${mocked.snow}`);
    else ok(`${name}: mocked forecast draws rain and snow bars`);
    if (name === 'lp') {
      if (!/On the ground/.test(mocked.tot) || !/new in/.test(mocked.tot) || !/rain/i.test(mocked.tot)) fail(`${name}: mocked totals ${JSON.stringify(mocked.tot)}`);
      else ok(`${name}: mocked header shows depth on the ground plus new snow`);
      if (!/Snow on ground/.test(mocked.legend)) fail(`${name}: legend ${JSON.stringify(mocked.legend)}`);
      else ok(`${name}: legend names snow on ground`);
      if (!/Uihlein Farm/.test(mocked.how) || !/upper estimate/.test(mocked.how)) fail(`${name}: how-this-works ${JSON.stringify(mocked.how)}`);
      else ok(`${name}: how-this-works notes the farm depth and settling`);
      const depthLine = await evaluate(cdp, `!!document.querySelector('#pchart polyline.psdepth')`);
      if (!depthLine) fail(`${name}: measured snow-depth line missing`);
      else ok(`${name}: past side draws measured snow depth`);
      const endLab = await evaluate(cdp, `document.querySelector('#pchart text.pctot')?.textContent || ''`);
      if (!/^\d/.test(endLab) || parseFloat(endLab) < 10) fail(`${name}: projected depth label ${JSON.stringify(endLab)}`);
      else ok(`${name}: forecast line ends at projected depth ${endLab}`);
    } else {
      if (!/rain/i.test(mocked.tot) || !/snow/i.test(mocked.tot)) fail(`${name}: mocked totals ${JSON.stringify(mocked.tot)}`);
      else ok(`${name}: mocked totals mention rain and snow`);
      if (/Snow on ground/.test(mocked.legend) || /On the ground/.test(mocked.tot)) fail(`${name}: NYC picked up Lake Placid snow-depth UI`);
      else ok(`${name}: NYC legend stays on the forecast snow total`);
    }
    if (!mocked.cum) fail(`${name}: mocked snow is missing the cumulative line`);
    else ok(`${name}: mocked snow draws a cumulative total line`);
    if ((/Snow next/.test(mocked.tot) || /On the ground/.test(mocked.tot)) && (mocked.h < 110 || mocked.h > 190)) fail(`${name}: mocked tall strip height ${mocked.h}`);
    else if (/Snow next/.test(mocked.tot) || /On the ground/.test(mocked.tot)) ok(`${name}: mocked tall strip is taller (${mocked.h.toFixed(1)} px)`);
    if (!/Rain, inches of water/.test(mocked.legend) || !/Snow, inches of snow/.test(mocked.legend)) fail(`${name}: legend ${JSON.stringify(mocked.legend)}`);
    else ok(`${name}: legend names rain water and snow depth`);
    if (!/snow-to-liquid ratio/.test(mocked.how)) fail(`${name}: how-this-works ${JSON.stringify(mocked.how)}`);
    else ok(`${name}: how-this-works mentions the snow-to-liquid ratio`);

    await evaluate(cdp, `document.querySelector('#spant button[data-span="48h"]').click()`);
    await waitFor(cdp, `LPAxis.mode === '48h' && document.querySelector('#pchart svg.axis .nowline')`);
    const hourAmt = await evaluate(cdp, `(() => {
      const A = LPAxis, rg = A.range();
      const futPx = A.x(rg.now, rg) + 0.55 * (A.W - A.R - A.x(rg.now, rg));
      const snowHour = (window.LPForecast.snow || []).map(b => b.t + 2 * 36e5).find(t => t > rg.now + 36e5) || (rg.now + 2 * 36e5);
      const hour = LPScrub.snapHour(A.x(snowHour, rg), rg);
      LPScrub.place(hour);
      return {kind: hour.kind, tread: document.querySelector('#tread').innerText, px: document.querySelector('#pcross') && !document.querySelector('#pcross').hidden};
    })()`);
    if (hourAmt.kind !== 'forecast') fail(`${name}: expected forecast hour`);
    if (!hourAmt.px) fail(`${name}: scrubbing did not draw the precip hour line`);
    else ok(`${name}: scrubber hour line runs through the precip strip`);
    if (name === 'lp') {
      if (!/on ground/.test(hourAmt.tread)) fail(`${name}: temp readout missing snow on ground ${JSON.stringify(hourAmt.tread)}`);
      else ok(`${name}: temp readout shows projected snow on the ground`);
      if (!/new this hour/.test(hourAmt.tread) && !/this hour/.test(hourAmt.tread)) fail(`${name}: temp readout missing hour snow ${JSON.stringify(hourAmt.tread)}`);
      else ok(`${name}: temp readout includes new snow this hour`);
      const pastRead = await evaluate(cdp, `(() => {
        const A = LPAxis, rg = A.range();
        const pastPx = A.L + 0.25 * (A.x(rg.now, rg) - A.L);
        const hour = LPScrub.snapHour(pastPx, rg);
        LPScrub.place(hour);
        return {kind: hour.kind, tread: document.querySelector('#tread').innerText, pread: document.querySelector('#pread')?.textContent || ''};
      })()`);
      if (pastRead.kind !== 'measured') fail(`${name}: expected measured hour`);
      if (!/on ground/.test(pastRead.tread) && !/on ground/.test(pastRead.pread)) fail(`${name}: past readout missing measured depth ${JSON.stringify(pastRead)}`);
      else ok(`${name}: past hours show measured snow depth`);
    } else if (!/❄️/.test(hourAmt.tread) && !/0\.\d+"/.test(hourAmt.tread) && !/<0\.1"/.test(hourAmt.tread)) {
      fail(`${name}: temp readout missing amount ${JSON.stringify(hourAmt.tread)}`);
    } else ok(`${name}: temp readout includes a rain or snow amount`);

    cdp.close();
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    try { fs.rmSync(userDir, {recursive: true, force: true}); } catch (e) {}
  }
}

(async () => {
  const P = loadHelpers();
  checkSplit(P);
  checkTotals(P);
  await checkPage('/', 'lp');
  await checkPage('/nyc/', 'nyc');
  if (process.exitCode) {
    console.error('precip tests failed');
    process.exit(1);
  }
  console.log('precip tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
