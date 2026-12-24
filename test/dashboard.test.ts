import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Dashboard } from '../src/dashboard.ts';
import { PiMonitor } from '../src/monitor.ts';
import { config, fakePi, readings, testLog } from './helpers.ts';

const password = 'hunter2';
const monitor = new PiMonitor(
  config({ host: '192.168.1.30', username: 'pi', password }),
  testLog(),
  fakePi(() => readings({ storage: { usedBytes: 9, totalBytes: 10, usedPercent: 95 } })),
);
const dashboard = new Dashboard([monitor]);

before(() => dashboard.listen(0));
after(() => dashboard.close());

const ask = (path: string, method = 'GET') => fetch(`http://127.0.0.1:${dashboard.port}${path}`, { method });

test('the page and its files', async () => {
  const page = await ask('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy')!, /default-src 'self'/);
  assert.match(await page.text(), /<title>Raspberry Monitor<\/title>/);
  for (const file of ['/dashboard.js', '/theme.js', '/icon.png', '/home.svg']) {
    assert.equal((await ask(file)).status, 200, file);
  }
  assert.equal((await ask('/nothing')).status, 404);
  assert.equal((await ask('/../package.json')).status, 404);
});

test('the state: before the first reading, and after it, without the serial number and the login', async () => {
  assert.equal((await (await ask('/state')).json()).pis[0].readings, undefined);
  await monitor.poll();
  const text = await (await ask('/state')).text();
  const state = JSON.parse(text);
  assert.match(state.version, /^\d+\.\d+\.\d+$/);
  assert.equal(state.pis[0].name, 'Raspberry Pi');
  assert.equal(state.pis[0].readings.temperature, 59.9);
  assert.deepEqual(state.pis[0].reasons, ['storage']);
  assert.deepEqual(state.pis[0].problems, ['The storage is 95 % full']);
  assert.doesNotMatch(text, /deadbeef|hunter2|username/);
});

test('it is read only', async () => {
  assert.equal((await ask('/state', 'POST')).status, 405);
  assert.equal((await ask('/', 'HEAD')).status, 200);
  assert.equal((await ask('/pi/0/restart', 'POST')).status, 405);
});
