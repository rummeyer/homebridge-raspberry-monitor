import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_ALARMS, DEFAULT_SENSORS, DEFAULTS, placeOf, readConfig, wholeIn } from '../src/config.ts';

const password = 'hunter2';
const remote = { name: 'Attic', host: '192.168.1.30', username: 'pi', password };

test('an empty config is the Pi Homebridge runs on, with all defaults', () => {
  const { config, problems } = readConfig({});
  assert.deepEqual(problems, []);
  assert.deepEqual(JSON.parse(JSON.stringify(config)), {
    pis: [{
      name: 'Raspberry Pi', host: '', port: 22, username: '', privateKey: '', hostKey: '',
      sensors: DEFAULT_SENSORS, alarms: DEFAULT_ALARMS, maxTemperature: 80, maxStorage: 90,
    }],
    pollSeconds: 15, dashboard: false, dashboardPort: 8585,
  });
  assert.deepEqual(readConfig({ pis: [] }).config.pis, []);
});

test('several Pis, each with its own settings', () => {
  const { config, problems } = readConfig({ pis: [{ sensors: { cpu: false, fan: 'no' } }, { ...remote, port: '2222', maxTemperature: 75, maxStorage: 0, alarms: { storage: false } }] });
  assert.deepEqual(problems, []);
  const [here, attic] = config.pis;
  assert.deepEqual(here!.sensors, { ...DEFAULT_SENSORS, cpu: false });
  assert.deepEqual([attic!.name, attic!.port, attic!.maxTemperature, attic!.maxStorage], ['Attic', 2222, 75, DEFAULTS.maxStorage]);
  assert.deepEqual(attic!.alarms, { ...DEFAULT_ALARMS, storage: false });
});

test('one that cannot work is left out, with why and without the password', () => {
  const { config, problems } = readConfig({
    pis: [{ ...remote, username: '' }, { name: 'Attic', host: '192.168.1.30', username: 'pi' }, { name: 'Lost', username: 'pi' }, remote, { ...remote, name: 'Again', host: '192.168.1.30 ' }, {}, {}],
  });
  assert.deepEqual(config.pis.map((pi) => pi.name), ['Attic', 'Raspberry Pi']);
  assert.deepEqual(problems, [
    'Attic: no username', 'Attic: no password and no private key', 'Lost: a username but no host', 'Again: 192.168.1.30 is in the settings twice', 'Raspberry Pi: this machine is in the settings twice',
  ]);
});

test('a Pi is known by where it is, so it can be renamed', () => {
  const place = (raw: object) => placeOf(readConfig({ pis: [raw] }).config.pis[0]!);
  assert.equal(place(remote), place({ ...remote, name: 'Cellar' }));
  assert.notEqual(place(remote), place({ ...remote, port: 2222 }));
  assert.equal(place({}), 'this');
});

test('whole numbers in their range only', () => {
  assert.equal(wholeIn(5, 1, 10, 7), 5);
  for (const value of [0, 11, 5.5, '', 'x', null, undefined]) {
    assert.equal(wholeIn(value, 1, 10, 7), 7);
  }
});

test('what is not a list, or not a Pi in it, does no harm', () => {
  assert.equal(readConfig({ pis: 'x' }).config.pis.length, 1);
  assert.deepEqual(readConfig({ pis: [null] }).config.pis.map((pi) => pi.name), ['Raspberry Pi']);
  assert.equal(readConfig({ pollSeconds: 1 }).config.pollSeconds, DEFAULTS.pollSeconds, 'no faster than every 5 s');
});

test('a config with what earlier versions had is taken, without it', () => {
  const { config, problems } = readConfig({ dashboardRestart: true, pis: [{ scripts: [{ name: 'Update', command: 'x' }], sensors: { restart: true }, alarms: { script: true } }] });
  assert.deepEqual(problems, []);
  assert.deepEqual(config, readConfig({}).config);
});
