#!/usr/bin/env node
'use strict';
// Matching time domains and aligned "now" X coordinates for the Temp and Wind charts.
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
      if (rel === '/') rel = '/index.html';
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
  await waitFor(cdp, `!!(document.querySelector('#chart svg.axis .nowline') && document.querySelector('#wchart svg.axis .nowline'))`);
  return cdp;
}

async function setSpan(cdp, span) {
  const sel = span === '48h' ? '#spant button[data-span="48h"]' : '#spant button[data-span="week"]';
  await evaluate(cdp, `document.querySelector(${JSON.stringify(sel)}).click()`);
  await waitFor(cdp, `window.LPAxis && LPAxis.mode === ${JSON.stringify(span)} && document.querySelector('#chart svg.axis .nowline') && document.querySelector('#wchart svg.axis .nowline')`);
}

async function measure(cdp) {
  return evaluate(cdp, `(() => {
    const A = window.LPAxis;
    const rg = A.range();
    const wr = A.windRange();
    const tLine = document.querySelector('#chart svg.axis .nowline');
    const wLine = document.querySelector('#wchart svg.axis .nowline');
    const pLine = document.querySelector('#pchart svg.axis .nowline');
    const tSvg = document.querySelector('#chart svg.axis');
    const wSvg = document.querySelector('#wchart svg.axis');
    const tCard = document.querySelector('#chart').closest('.c.chart');
    const wCard = document.querySelector('#wchart').closest('.c.chart');
    const ts = getComputedStyle(tCard), ws = getComputedStyle(wCard);
    const ribbon = document.querySelector('#wchart svg.axis line.nowline');
    return {
      mode: A.mode,
      range: rg,
      windRange: wr,
      nowX: A.x(rg.now, rg),
      windNowX: A.x(wr.now, wr),
      plotMid: A.L + 0.5 * (A.W - A.L - A.R),
      weekNowX: A.L + A.PAST * (A.W - A.L - A.R),
      tempRectX: tLine.getBoundingClientRect().x,
      windRectX: wLine.getBoundingClientRect().x,
      precipRectX: pLine ? pLine.getBoundingClientRect().x : null,
      precipVb: document.querySelector('#pchart svg.axis')?.getAttribute('viewBox') || null,
      tempSvg: {w: tSvg.getBoundingClientRect().width, vb: tSvg.getAttribute('viewBox'), L: A.L, R: A.R},
      windSvg: {w: wSvg.getBoundingClientRect().width, vb: wSvg.getAttribute('viewBox')},
      pad: {temp: ts.paddingLeft + '/' + ts.paddingRight, wind: ws.paddingLeft + '/' + ws.paddingRight},
      labels: {
        temp: [...document.querySelectorAll('#spant button')].map(b => b.textContent.trim()),
        wind: [...document.querySelectorAll('#wspant button')].map(b => b.textContent.trim()),
        tempOn: document.querySelector('#spant button.on')?.textContent.trim(),
        windOn: document.querySelector('#wspant button.on')?.textContent.trim()
      },
      ribbonNow: ribbon ? ribbon.getBoundingClientRect().x : null
    };
  })()`);
}

function sameDomain(a, b) {
  return a.t0 === b.t0 && a.t1 === b.t1 && a.now === b.now && a.mode === b.mode;
}

async function checkView(cdp, span, viewportName) {
  await setSpan(cdp, span);
  const m = await measure(cdp);
  const tag = `${viewportName} ${span}`;
  if (m.labels.temp.join('|') !== '48 h|8 day') fail(`${tag}: temp labels ${m.labels.temp}`);
  else ok(`${tag}: temp labels 48 h / 8 day`);
  if (m.labels.wind.join('|') !== '48 h|8 day') fail(`${tag}: wind labels ${m.labels.wind}`);
  else ok(`${tag}: wind labels 48 h / 8 day`);
  const want = span === '48h' ? '48 h' : '8 day';
  if (m.labels.tempOn !== want || m.labels.windOn !== want) fail(`${tag}: toggles not synced (${m.labels.tempOn} / ${m.labels.windOn})`);
  else ok(`${tag}: toggles synced on ${want}`);
  if (!sameDomain(m.range, m.windRange)) fail(`${tag}: domains differ ${JSON.stringify(m.range)} vs ${JSON.stringify(m.windRange)}`);
  else ok(`${tag}: matching domains t0=${m.range.t0} t1=${m.range.t1} now=${m.range.now}`);
  if (span === '48h') {
    if (m.range.t1 - m.range.t0 !== 48 * HOUR) fail(`${tag}: 48 h span is ${m.range.t1 - m.range.t0}`);
    if (m.range.now - m.range.t0 !== 24 * HOUR || m.range.t1 - m.range.now !== 24 * HOUR) fail(`${tag}: 48 h window is not 24 h either side of now`);
    if (Math.abs(m.nowX - m.plotMid) > 0.05) fail(`${tag}: now is not at plot midpoint (${m.nowX} vs ${m.plotMid})`);
    else ok(`${tag}: 48 h now sits at 50% of the plot`);
  } else {
    if (m.range.now - m.range.t0 !== 24 * HOUR) fail(`${tag}: 8 day past window is not 24 h`);
    if (Math.abs(m.nowX - m.weekNowX) > 0.05) fail(`${tag}: 8 day now x ${m.nowX} != ${m.weekNowX}`);
    else ok(`${tag}: 8 day now uses the shared past/future split`);
  }
  if (Math.abs(m.nowX - m.windNowX) > 0.001) fail(`${tag}: x(now) differs ${m.nowX} vs ${m.windNowX}`);
  const dx = Math.abs(m.tempRectX - m.windRectX);
  if (dx > 1) fail(`${tag}: rendered now X differs by ${dx.toFixed(3)} px (${m.tempRectX} vs ${m.windRectX})`);
  else ok(`${tag}: rendered now X matches within 1 px (Δ ${dx.toFixed(3)})`);
  if (m.tempSvg.vb.split(' ')[2] !== '400' || m.windSvg.vb.split(' ')[2] !== '400') fail(`${tag}: viewBox width mismatch ${m.tempSvg.vb} / ${m.windSvg.vb}`);
  else ok(`${tag}: both SVGs use viewBox width 400`);
  if (Math.abs(m.tempSvg.w - m.windSvg.w) > 0.5) fail(`${tag}: SVG CSS widths differ ${m.tempSvg.w} vs ${m.windSvg.w}`);
  if (m.pad.temp !== m.pad.wind) fail(`${tag}: card padding differs ${m.pad.temp} vs ${m.pad.wind}`);
  else ok(`${tag}: card padding matches (${m.pad.temp})`);
  if (m.ribbonNow != null && Math.abs(m.ribbonNow - m.windRectX) > 1) fail(`${tag}: direction-strip now line is off by ${Math.abs(m.ribbonNow - m.windRectX)}`);
  if (m.precipRectX != null) {
    const pdx = Math.abs(m.precipRectX - m.tempRectX);
    if (pdx > 1) fail(`${tag}: precip now X differs by ${pdx.toFixed(3)} px (${m.precipRectX} vs ${m.tempRectX})`);
    else ok(`${tag}: precip now X matches temp within 1 px (Δ ${pdx.toFixed(3)})`);
    if (!m.precipVb || m.precipVb.split(' ')[2] !== '400') fail(`${tag}: precip viewBox ${m.precipVb}`);
    else ok(`${tag}: precip SVG uses viewBox width 400`);
  }
}

async function checkSyncFromWind(cdp) {
  await evaluate(cdp, `document.querySelector('#wspant button[data-wspan="48h"]').click()`);
  await waitFor(cdp, `LPAxis.mode === '48h'`);
  const on = await evaluate(cdp, `({temp: document.querySelector('#spant button.on').textContent.trim(), wind: document.querySelector('#wspant button.on').textContent.trim()})`);
  if (on.temp !== '48 h' || on.wind !== '48 h') fail(`wind toggle did not sync temp chart (${on.temp} / ${on.wind})`);
  else ok('wind 48 h toggle updates both charts');
  await evaluate(cdp, `document.querySelector('#wspant button[data-wspan="week"]').click()`);
  await waitFor(cdp, `LPAxis.mode === 'week'`);
  const on2 = await evaluate(cdp, `({temp: document.querySelector('#spant button.on').textContent.trim(), wind: document.querySelector('#wspant button.on').textContent.trim()})`);
  if (on2.temp !== '8 day' || on2.wind !== '8 day') fail(`wind 8 day toggle did not sync (${on2.temp} / ${on2.wind})`);
  else ok('wind 8 day toggle updates both charts');
}

(async () => {
  const server = await serve();
  const port = server.address().port;
  const dbg = await freePort();
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpw-align-'));
  const chrome = await launchChrome(dbg, userDir);
  const url = `http://127.0.0.1:${port}/`;
  try {
    for (const vp of [{name: 'desktop', width: 1280, height: 1800, mobile: false}, {name: 'mobile', width: 390, height: 1600, mobile: true}]) {
      const cdp = await openPage(dbg, url, vp);
      try {
        const def = await evaluate(cdp, `({mode: LPAxis.mode, temp: document.querySelector('#spant button.on').textContent.trim(), wind: document.querySelector('#wspant button.on').textContent.trim()})`);
        if (def.mode !== 'week' || def.temp !== '8 day' || def.wind !== '8 day') fail(`${vp.name}: default span is not shared 8 day (${JSON.stringify(def)})`);
        else ok(`${vp.name}: both charts start on 8 day`);
        await checkView(cdp, '48h', vp.name);
        await checkView(cdp, 'week', vp.name);
        if (vp.name === 'desktop') await checkSyncFromWind(cdp);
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
    console.error('align-now tests failed');
    process.exit(1);
  }
  console.log('align-now tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
