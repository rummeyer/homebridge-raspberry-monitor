/** The dashboard's page as a browser shows it, for what the plugin may answer. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import type { PiSnapshot } from '../src/monitor.ts';
import { readings } from './helpers.ts';
import { file, page, settle } from './page.ts';

const { serial: _serial, ...healthy } = readings({ clock: { now: 1500, max: 2400 }, swapBytes: 97280 * 1024, watts: 3, network: { down: 23_400_000, up: 1_250_000 }, readOnly: false, failedServices: [] });
const pi = (overrides: Partial<PiSnapshot> = {}): PiSnapshot => ({ name: 'Raspberry Pi', online: true, readings: healthy, problems: [], reasons: [], ...overrides });

async function show(...pis: PiSnapshot[]) {
  const { window, document, pass, run } = page(readFileSync(file('web/index.html'), 'utf8'));
  const answer = { pis, up: true };
  window.fetch = async () => {
    if (!answer.up) {
      throw new Error('gone');
    }
    return { json: async () => ({ version: '1.2.3', pis: answer.pis }) };
  };
  run('web/dashboard.js');
  await settle();
  return {
    document, pass, answer,
    /** The tiles by name: "value | state", and what kind they are. */
    tiles(section = 0): Record<string, string> {
      const tiles = [...document.querySelectorAll('#pis section')[section].querySelectorAll('.tile')] as any[];
      return Object.fromEntries(tiles.map((tile) => {
        const text = (part: string) => tile.querySelector(part).textContent;
        const kind = tile.className.replace(/card|tile/g, '').trim();
        return [text('.name'), `${text('.value')} | ${text('.state')}${kind ? ` | ${kind}` : ''}`];
      }));
    },
  };
}

test('a healthy Pi: a tile for everything it reads', async () => {
  const { document, tiles } = await show(pi({ updates: 0 }));
  assert.deepEqual(tiles(), {
    Alarm: '✓ | All is well', Temperature: '60°C | Normal', Fan: '3,814rpm | Speed 49 % | running', CPU: '7% | Load · 1.5 GHz', Memory: '31% | of 8 GB · 95 MB swap',
    Storage: '61% used | 36 GB of 62 GB', 'Power supply': '✓ | Voltage is stable', 'Power draw': '3.0W | The board, without USB', Network: '23Mbit/s | 1.3 Mbit/s sent',
    Services: '✓ | All are running', Updates: '✓ | Up to date',
  });
  assert.equal(document.querySelector('h2').textContent, 'Raspberry PiRaspberry Pi 5 Model B Rev 1.0 · Debian GNU/Linux 12 (bookworm) · up 2 h 2 min');
  assert.equal(document.getElementById('version').textContent, 'Version 1.2.3');
  assert.match(document.getElementById('updated').textContent, /^Updated \d\d:\d\d:\d\d$/);
  assert.equal(document.querySelector('.problems'), null);
  assert.equal(document.querySelector('.bar span').style.width, '49%');
});

test('everything wrong at once: marked, with the reasons below', async () => {
  const { document, tiles } = await show(pi({
    problems: ['Too hot: 85 °C', 'Failed: docker, deconz'], reasons: ['fan', 'heat', 'power', 'storage', 'services'], updates: 12,
    readings: { ...healthy, temperature: 85, fan: { rpm: 0, drive: 100 }, throttling: { underVoltage: true, slowed: false }, failedServices: ['docker', 'deconz'], swapBytes: 1.5 * 2 ** 30 },
  }));
  const shown = tiles();
  assert.equal(shown.Alarm, '! | Needs attention | trouble');
  assert.equal(shown.Temperature, '85°C | Too hot | trouble');
  assert.equal(shown.Fan, '0rpm | Does not turn | trouble');
  assert.equal(shown.Memory, '31% | of 8 GB · 1.5 GB swap');
  assert.equal(shown.Storage, '61% used | Nearly full | trouble');
  assert.equal(shown['Power supply'], '! | Low voltage | trouble');
  assert.equal(shown.Services, '2failed | docker, deconz | trouble');
  assert.equal(shown.Updates, '12 | To install');
  assert.deepEqual([...document.querySelectorAll('.problems li')].map((li: any) => li.textContent), ['Too hot: 85 °C', 'Failed: docker, deconz']);
});

test('a storage that can only be read, a slowed CPU, and a fan at rest', async () => {
  const { tiles } = await show(pi({ readings: { ...healthy, readOnly: true, fan: { rpm: 0, drive: 0 }, throttling: { underVoltage: false, slowed: true }, storage: { usedBytes: 1.2e12, totalBytes: 2e12, usedPercent: 60 } } }));
  assert.equal(tiles().Storage, '60% used | Read-only: may be failing | trouble');
  assert.equal(tiles().Temperature, '60°C | CPU slowed down | busy');
  assert.equal(tiles().Fan, '0rpm | Not needed now | idle');
  const big = await show(pi({ readings: { ...healthy, storage: { usedBytes: 1.2e12, totalBytes: 2e12, usedPercent: 60 } } }));
  assert.equal(big.tiles().Storage, '60% used | 1.2 TB of 2.0 TB');
});

test('a machine that says little has tiles only for what it knows', async () => {
  const { tiles, document } = await show(pi({ readings: { at: 0 } }));
  assert.deepEqual(tiles(), { Alarm: '✓ | All is well', Temperature: '– | Normal', Fan: '– | No fan found | idle', CPU: '– | Load', Memory: '– | In use' });
  assert.equal(document.querySelector('h2 .about'), null);
});

test('a Pi that no longer answers keeps its last values, as such; one that never did says why', async () => {
  const { tiles } = await show(pi({ online: false, error: 'no route' }), pi({ name: 'Attic', online: false, readings: undefined, error: 'it refused the login' }), pi({ online: false, readings: undefined }));
  const shown = tiles();
  assert.equal(shown.Alarm, '✓ | Does not answer | stale');
  for (const name of ['Temperature', 'CPU', 'Power draw', 'Network', 'Services']) {
    assert.match(shown[name]!, /\| Last known \| stale$/, name);
  }
  assert.deepEqual(tiles(1), { Temperature: '– | it refused the login | stale' });
  assert.deepEqual(tiles(2), { Temperature: '– | No readings yet | stale' });
});

test('how long it has been up, from minutes to days', async () => {
  const up = async (uptimeSeconds: number) => (await show(pi({ readings: { ...healthy, uptimeSeconds } }))).document.querySelector('.about').textContent.split(' · ').at(-1);
  assert.equal(await up(300), 'up 5 min');
  assert.equal(await up(3 * 86400 + 7200), 'up 3 d 2 h');
});

test('it asks again every five seconds, and says when the plugin is gone', async () => {
  const { document, tiles, pass, answer } = await show(pi());
  answer.pis = [pi({ readings: { ...healthy, temperature: 70 } })];
  await pass(5000);
  assert.match(tiles().Temperature!, /^70/);
  answer.up = false;
  await pass(5000);
  assert.equal(document.getElementById('updated').textContent, 'The plugin cannot be reached.');
  assert.match(tiles().Temperature!, /^70/, 'what was there stays');
});

test('nothing to show: no Pi, and no answer from the start', async () => {
  const { document, answer, pass } = await show();
  assert.equal(document.getElementById('pis').textContent, 'No Raspberry Pi set up yet.');
  const other = page(readFileSync(file('web/index.html'), 'utf8'));
  other.window.fetch = async () => Promise.reject(new Error('gone'));
  other.run('web/dashboard.js');
  await settle();
  assert.equal(other.document.getElementById('pis').textContent, '');
  answer.up = false;
  await pass(5000);
});

test('names and errors are text, never HTML', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const { document } = await show(pi({ name: evil, problems: [evil], reasons: ['services'], readings: { ...healthy, model: evil, failedServices: [evil] } }), pi({ readings: undefined, online: false, error: evil }));
  assert.equal(document.querySelector('#pis img'), null);
  assert.ok(document.querySelector('h2').textContent.startsWith(evil));
});

// ---- The look ---------------------------------------------------------------

function look(prepare: (window: Record<string, any>) => void = () => undefined, html = readFileSync(file('web/index.html'), 'utf8')) {
  const { window, document, run } = page(html);
  prepare(window);
  run('web/theme.js');
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  const button = document.querySelector('[data-theme-switch]');
  return { window, document, button, theme: () => document.documentElement.getAttribute('data-theme') };
}

test('the look: Home at first, then light and dark, remembered, and Home again', () => {
  const { window, document, button, theme } = look();
  const icon = () => document.querySelector('link[rel="icon"]').getAttribute('href');
  assert.deepEqual([theme(), document.title, icon()], ['home', 'Home (Raspberry Monitor)', 'home.svg']);
  button.click();
  assert.deepEqual([theme(), document.title, icon(), button.title], ['light', 'Raspberry Monitor', 'icon.png', 'Light']);
  button.click();
  assert.equal(theme(), 'dark');
  assert.match(button.getAttribute('aria-label'), /now Dark/);
  assert.equal(window.localStorage.getItem('raspberry-monitor.theme'), 'dark');
  button.click();
  assert.equal(theme(), 'home');
  assert.equal(window.localStorage.length, 0);
});

test('the look: the one chosen before, and Home for one unknown', () => {
  const stored = (value: string) => look((window) => window.localStorage.setItem('raspberry-monitor.theme', value)).theme();
  assert.equal(stored('dark'), 'dark');
  assert.equal(stored('pink'), 'home');
});

test('the look works without storage, and without its switch', () => {
  const { button, theme } = look((window) => Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('denied'); } }));
  assert.equal(theme(), 'home');
  button.click();
  assert.equal(theme(), 'light');
  assert.equal(look(undefined, '<!doctype html><html><body></body></html>').theme(), 'home');
});
