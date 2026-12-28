#!/usr/bin/env node
'use strict';
// Precipitation probability labels: rain / snow / mix for the temp chart readout.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
function fail(msg) { console.error('FAIL:', msg); process.exitCode = 1; }
function ok(msg) { console.log('ok:', msg); }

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
  if (!ctx.LPPrecip || typeof ctx.LPPrecip.precipType !== 'function') {
    throw new Error('LPPrecip.precipType was not published');
  }
  return ctx.LPPrecip;
}

function expect(P, hour, want, label) {
  const got = P.precipType(hour);
  if (got !== want) fail(`${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)} from ${JSON.stringify(hour)}`);
  else ok(label);
}

const P = loadHelpers();

expect(P, {snow: 0.8, rain: 0, temp: 27, shortForecast: 'Light Snow'}, 'snow', 'snow > 0 labels snow');
expect(P, {snow: 0.05, rain: 0, temp: 34, shortForecast: 'Cloudy'}, 'snow', 'trace snow amount labels snow even above freezing');
expect(P, {snow: 0, rain: 0, temp: 32, shortForecast: 'Cloudy'}, 'snow', 'freezing temp <= 32°F labels snow');
expect(P, {snow: 0, rain: 0, temp: 27, shortForecast: ''}, 'snow', '27°F with no liquid-only wording labels snow');
expect(P, {snow: 0, rain: 0, temp: 31, shortForecast: 'Mostly Cloudy'}, 'snow', 'freezing cloudy hour labels snow');
expect(P, {snow: 0.4, rain: 0.12, temp: 33, shortForecast: 'Cloudy'}, 'mix', 'mixed snow and liquid rain labels mix');
expect(P, {snow: 0, rain: 0, temp: 30, shortForecast: 'Chance Sleet'}, 'mix', 'sleet labels mix');
expect(P, {snow: 0, rain: 0.05, temp: 31, shortForecast: 'Freezing Rain'}, 'mix', 'freezing rain labels mix');
expect(P, {snow: 0, rain: 0, temp: 29, shortForecast: 'Wintry Mix'}, 'mix', 'wintry mix labels mix');
expect(P, {snow: 0.2, rain: 0.1, temp: 33, shortForecast: 'Rain And Snow'}, 'mix', 'rain and snow wording labels mix');
expect(P, {snow: 0, rain: 0.2, temp: 48, shortForecast: 'Light Rain'}, 'rain', 'warm rain labels rain');
expect(P, {snow: 0, rain: 0.15, temp: 55, shortForecast: 'Chance Rain Showers'}, 'rain', 'warm showers label rain');
expect(P, {snow: 0, rain: 0.1, temp: 31, shortForecast: 'Rain'}, 'rain', 'clearly liquid-only rain stays rain at freezing temps');
expect(P, {snow: 0, rain: 0, temp: 40, shortForecast: 'Partly Sunny'}, 'rain', 'warm dry hour defaults to rain');
expect(P, {snow: 0, rain: 0, temp: 33, shortForecast: 'Chance Light Snow'}, 'snow', 'snow wording labels snow above freezing');
expect(P, {snow: 0, rain: 0, temp: 28, shortForecast: 'Snow Showers Likely'}, 'snow', 'snow showers label snow');

if (process.exitCode) {
  console.error('precip label tests failed');
  process.exit(1);
}
console.log('precip label tests passed');
