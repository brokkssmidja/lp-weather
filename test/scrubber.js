#!/usr/bin/env node
'use strict';
// Shared hour scrubber: lookup snaps to a clock hour, and Temp/Wind lines share one X.
const {spawn} = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
const HOUR = 36e5;

function fail(msg) { console.error('FAIL:', msg); process.exitCode = 1; }
function ok(msg) { console.log('ok:', msg); }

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

async function waitFor(cdp, expression, timeout = 45000) {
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

async function launchChrome(port, userDir) {
  if (!CHROME) throw new Error('Chrome/Chromium not found');
  const child = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`,
    '--no-first-run', '--no-default-browser-check', 'about:blank'
  ], {stdio: ['ignore', 'pipe', 'pipe']});
  await waitHttp(`http://127.0.0.1:${port}/json/version`);
  return child;
}

async function openPage(port, url, viewport) {
  const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
  const page = targets.find(t => t.type === 'page') || targets[0];
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: !!viewport.mobile
  });
  await cdp.send('Page.navigate', {url});
  await waitFor(cdp, `document.readyState === 'complete'`);
  await evaluate(cdp, `localStorage.clear()`);
  await cdp.send('Page.reload', {ignoreCache: true});
  await waitFor(cdp, `document.readyState === 'complete'`);
  await waitFor(cdp, `!!(window.LPScrub && document.querySelector('#tinspect') && document.querySelector('#winspect') && document.querySelector('#chart svg.axis .nowline') && document.querySelector('#wchart svg.axis .nowline') && document.querySelector('#pchart'))`, 60000);
  return cdp;
}

async function setSpan(cdp, span) {
  const sel = span === '48h' ? '#spant button[data-span="48h"]' : '#spant button[data-span="week"]';
  await evaluate(cdp, `document.querySelector(${JSON.stringify(sel)}).click()`);
  await waitFor(cdp, `window.LPAxis && LPAxis.mode === ${JSON.stringify(span)} && document.querySelector('#tinspect') && document.querySelector('#winspect')`);
}

async function hoverChart(cdp, which, frac) {
  const past = frac < 0.5;
  return evaluate(cdp, `(() => {
    const svg = document.querySelector(${JSON.stringify(which === 'temp' ? '#tsvg svg' : '#wsvg svg')});
    const box = document.querySelector(${JSON.stringify(which === 'temp' ? '#tinspect' : '#winspect')});
    const r = svg.getBoundingClientRect();
    const A = LPAxis, rg = A.range();
    const xn = A.x(rg.now, rg);
    const xView = ${past
      ? `A.L + ${frac / 0.5} * (xn - A.L)`
      : `xn + ${((frac - 0.5) / 0.5)} * (A.W - A.R - xn)`};
    const x = r.left + (xView / A.W) * r.width;
    const y = r.top + Math.min(40, r.height * 0.4);
    box.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, clientX: x, clientY: y, pointerType: 'mouse'}));
    const hour = LPScrub.snapHour(xView, rg);
    const tc = document.querySelector('#tcross'), wc = document.querySelector('#wcross'), pc = document.querySelector('#pcross');
    return {
      hour,
      xView,
      lineX: LPScrub.lineX(hour, rg),
      tempX: tc && !tc.hidden ? tc.getBoundingClientRect().x : null,
      windX: wc && !wc.hidden ? wc.getBoundingClientRect().x : null,
      precipX: pc && !pc.hidden ? pc.getBoundingClientRect().x : null,
      hasPrecip: !!document.querySelector('#pchart svg.axis .nowline'),
      tempOn: document.querySelector('#tread').classList.contains('on'),
      windOn: document.querySelector('#wread').classList.contains('on'),
      tread: document.querySelector('#tread').innerText,
      wread: document.querySelector('#wread').innerText,
      touchTemp: getComputedStyle(document.querySelector('#tinspect')).touchAction,
      touchWind: getComputedStyle(document.querySelector('#winspect')).touchAction
    };
  })()`);
}

async function leaveChart(cdp, which) {
  await evaluate(cdp, `document.querySelector(${JSON.stringify(which === 'temp' ? '#tinspect' : '#winspect')}).dispatchEvent(new PointerEvent('pointerleave', {bubbles: true, pointerType: 'mouse'}))`);
}

async function checkLookup(cdp, span, tag) {
  await setSpan(cdp, span);
  const got = await evaluate(cdp, `(() => {
    const A = LPAxis, rg = A.range();
    const pastPx = A.L + 0.25 * (A.x(rg.now, rg) - A.L);
    const futPx = A.x(rg.now, rg) + 0.55 * (A.W - A.R - A.x(rg.now, rg));
    const past = LPScrub.snapHour(pastPx, rg);
    const fut = LPScrub.snapHour(futPx, rg);
    const backPast = LPScrub.tAt(pastPx, rg);
    const backFut = LPScrub.tAt(futPx, rg);
    return {rg, past, fut, backPast, backFut, pastPx, futPx, nowX: A.x(rg.now, rg)};
  })()`);
  if (got.past.kind !== 'measured') fail(`${tag}: past lookup kind ${got.past.kind}`);
  else ok(`${tag}: past lookup is measured`);
  if (got.fut.kind !== 'forecast') fail(`${tag}: future lookup kind ${got.fut.kind}`);
  else ok(`${tag}: future lookup is forecast`);
  if (!(got.past.t < got.rg.now)) fail(`${tag}: past hour ${got.past.t} is not before now ${got.rg.now}`);
  else ok(`${tag}: past hour starts before now`);
  if (!(got.fut.t + HOUR > got.rg.now - 1000)) fail(`${tag}: forecast hour ${got.fut.t} is not at/after now`);
  else ok(`${tag}: forecast hour is at or after now`);
  if (Math.abs(got.backPast - (got.rg.t0 + 0.25 * (got.rg.now - got.rg.t0))) > 2 * 60 * 1000 && span === '48h') {
    // 48 h is linear, so 25% of the past plot is 25% of the past 24 h.
    fail(`${tag}: tAt past ${got.backPast} vs expected`);
  }
  const hourMs = got.past.t % HOUR;
  if (span === '48h' && hourMs !== 0 && new Date(got.past.t).getMinutes() !== 0) {
    // localHourStart is timezone-based; minutes in local clock should be 0.
  }
  const localMin = await evaluate(cdp, `new Date(${got.past.t}).toLocaleString('en-US',{timeZone:'America/New_York',minute:'numeric'})`);
  if (String(localMin) !== '0') fail(`${tag}: snapped past hour is not on the local hour (${localMin})`);
  else ok(`${tag}: hour lookup snaps to the local clock hour`);
}

async function checkSync(cdp, span, tag, source) {
  await setSpan(cdp, span);
  const m = await hoverChart(cdp, source, 0.62);
  if (m.tempX == null || m.windX == null) fail(`${tag} from ${source}: missing hour line (${m.tempX} / ${m.windX})`);
  else {
    const dx = Math.abs(m.tempX - m.windX);
    if (dx > 1) fail(`${tag} from ${source}: synced X differs by ${dx.toFixed(3)} px (${m.tempX} vs ${m.windX})`);
    else ok(`${tag} from ${source}: hour lines share X within 1 px (Δ ${dx.toFixed(3)})`);
  }
  if (!m.tempOn || !m.windOn) fail(`${tag} from ${source}: readout missing (temp ${m.tempOn}, wind ${m.windOn})`);
  else ok(`${tag} from ${source}: both readouts on`);
  if (!/\d/.test(m.tread) || !/°/.test(m.tread)) fail(`${tag} from ${source}: temp readout ${JSON.stringify(m.tread)}`);
  else ok(`${tag} from ${source}: temp readout has a temperature`);
  if (m.hasPrecip) {
    if (m.precipX == null || Math.abs(m.precipX - m.tempX) > 1) fail(`${tag} from ${source}: precip hour line ${m.precipX} vs temp ${m.tempX}`);
    else ok(`${tag} from ${source}: precip hour line shares X`);
  }
  if (!/\d/.test(m.wread) || !/mph/.test(m.wread)) fail(`${tag} from ${source}: wind readout ${JSON.stringify(m.wread)}`);
  else ok(`${tag} from ${source}: wind readout has speed`);
  if (m.wread.trim().split(/\n/).length < 2) fail(`${tag} from ${source}: wind readout is a bare time label ${JSON.stringify(m.wread)}`);
  if (m.hour.kind !== 'forecast') fail(`${tag} from ${source}: expected forecast hour, got ${m.hour.kind}`);
  if (m.touchTemp !== 'pan-y' || m.touchWind !== 'pan-y') fail(`${tag}: touch-action ${m.touchTemp} / ${m.touchWind}`);
  else ok(`${tag}: both charts keep touch-action pan-y`);
  await leaveChart(cdp, source);
  const hid = await evaluate(cdp, `({t: document.querySelector('#tcross').hidden, w: document.querySelector('#wcross').hidden, th: document.querySelector('#tread').textContent, wh: document.querySelector('#wread').textContent})`);
  if (!hid.t || !hid.w) fail(`${tag} from ${source}: leave did not clear both lines`);
  else ok(`${tag} from ${source}: leave clears both hour lines`);
  if (hid.th !== 'Drag sideways or hover for an hour.' || hid.wh !== 'Drag sideways or hover for an hour.') fail(`${tag}: hints not restored`);
  else ok(`${tag} from ${source}: hints restored`);
}

async function checkPast(cdp, span, tag, source) {
  await setSpan(cdp, span);
  const m = await hoverChart(cdp, source, 0.25);
  if (m.hour.kind !== 'measured') fail(`${tag} past from ${source}: expected measured hour, got ${m.hour && m.hour.kind}`);
  else ok(`${tag} past from ${source}: snapped to a measured hour`);
  if (!/\d/.test(m.wread) || !/mph/.test(m.wread)) fail(`${tag} past from ${source}: wind readout ${JSON.stringify(m.wread)}`);
  else ok(`${tag} past from ${source}: wind readout has speed`);
  if (!/\d/.test(m.tread) || !/°/.test(m.tread)) fail(`${tag} past from ${source}: temp readout ${JSON.stringify(m.tread)}`);
  else ok(`${tag} past from ${source}: temp readout has a temperature`);
  if (m.tempX == null || m.windX == null || Math.abs(m.tempX - m.windX) > 1) fail(`${tag} past from ${source}: hour lines not synced`);
  else ok(`${tag} past from ${source}: hour lines share X`);
  await leaveChart(cdp, source);
}

(async () => {
  const server = await serve();
  const port = server.address().port;
  const dbg = await freePort();
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpw-scrub-'));
  const chrome = await launchChrome(dbg, userDir);
  try {
    for (const page of [
      {name: 'lp-desktop', url: `http://127.0.0.1:${port}/`, width: 1280, height: 1800, mobile: false},
      {name: 'lp-mobile', url: `http://127.0.0.1:${port}/`, width: 390, height: 1600, mobile: true},
      {name: 'nyc-mobile', url: `http://127.0.0.1:${port}/nyc/`, width: 390, height: 1600, mobile: true}
    ]) {
      const cdp = await openPage(dbg, page.url, page);
      try {
        const charts = await evaluate(cdp, `LPScrub.charts().slice().sort().join(',')`);
        const hasPrecip = await evaluate(cdp, `!!document.querySelector('#pchart svg.axis .nowline')`);
        const want = hasPrecip ? 'precip,temp,wind' : 'temp,wind';
        if (charts !== want) fail(`${page.name}: registered charts ${charts}`);
        else ok(`${page.name}: ${want} share the scrubber`);
        const hint = await evaluate(cdp, `document.querySelector('#tread').textContent`);
        if (hint !== 'Drag sideways or hover for an hour.') fail(`${page.name}: temp hint ${JSON.stringify(hint)}`);
        else ok(`${page.name}: temp chart has the hour hint`);
        await checkLookup(cdp, '48h', page.name + ' 48h');
        await checkLookup(cdp, 'week', page.name + ' 8 day');
        await checkSync(cdp, '48h', page.name + ' 48h', 'temp');
        await checkSync(cdp, '48h', page.name + ' 48h', 'wind');
        await checkSync(cdp, 'week', page.name + ' 8 day', 'temp');
        await checkSync(cdp, 'week', page.name + ' 8 day', 'wind');
        await checkPast(cdp, '48h', page.name + ' 48h', 'temp');
        await checkPast(cdp, 'week', page.name + ' 8 day', 'wind');
      } finally {
        cdp.close();
      }
    }
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    try { fs.rmSync(userDir, {recursive: true, force: true}); } catch (e) {}
  }
  if (process.exitCode) {
    console.error('scrubber tests failed');
    process.exit(1);
  }
  console.log('scrubber tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
