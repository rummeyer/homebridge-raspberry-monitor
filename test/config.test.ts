import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_ALARMS, DEFAULT_SENSORS, DEFAULTS, readConfig, wholeIn } from '../src/config.ts';

test('an empty config is all defaults', () => {
  assert.deepEqual(readConfig({}), { ...DEFAULTS, sensors: DEFAULT_SENSORS, alarms: DEFAULT_ALARMS, dashboard: false, dashboardRestart: false });
});

test('what is set is used, what makes no sense is not', () => {
  const config = readConfig({
    name: ' Pi ', sensors: { cpu: false, fan: 'no' }, alarms: { storage: false }, maxTemperature: 75, maxStorage: 0, pollSeconds: 1, dashboard: true, dashboardPort: '9000',
  });
  assert.equal(config.name, 'Pi');
  assert.deepEqual(config.sensors, { ...DEFAULT_SENSORS, cpu: false });
  assert.deepEqual(config.alarms, { ...DEFAULT_ALARMS, storage: false });
  assert.equal(config.maxTemperature, 75);
  assert.equal(config.maxStorage, DEFAULTS.maxStorage);
  assert.equal(config.pollSeconds, DEFAULTS.pollSeconds);
  assert.equal(config.dashboard, true);
  assert.equal(config.dashboardPort, 9000);
});

test('whole numbers in their range only', () => {
  assert.equal(wholeIn(5, 1, 10, 7), 5);
  for (const value of [0, 11, 5.5, '', 'x', null, undefined]) {
    assert.equal(wholeIn(value, 1, 10, 7), 7);
  }
});
