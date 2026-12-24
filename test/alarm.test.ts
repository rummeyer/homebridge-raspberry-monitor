import assert from 'node:assert/strict';
import test from 'node:test';

import { AlarmTracker } from '../src/alarm.ts';
import type { Readings } from '../src/readings.ts';
import { config, readings } from './helpers.ts';

/** A tracker fed one reading per step of [second, what differs from a healthy Pi]; the problems after each. */
function run(steps: [number, Partial<Readings>][], raw: Record<string, unknown> = {}): string[][] {
  const tracker = new AlarmTracker(config(raw));
  return steps.map(([second, overrides]) => {
    tracker.update(readings({ ...overrides, at: 1_000_000 + second * 1000 }));
    return tracker.problems;
  });
}

const stopped = { fan: { rpm: 0, drive: 100 } };
const STOPPED = ['The fan does not turn'];

test('a healthy Pi has no alarm', () => {
  assert.deepEqual(run([[0, {}], [60, {}]]), [[], []]);
});

test('a fan that should turn and does not, for 30 s', () => {
  assert.deepEqual(run([[0, stopped], [15, stopped], [30, stopped], [45, {}]]), [[], [], STOPPED, []]);
});

test('a fan starting up, or resting while the Pi is cool, is fine', () => {
  assert.deepEqual(run([[0, stopped], [15, {}], [30, stopped], [45, stopped]]), [[], [], [], []]);
  const resting = { fan: { rpm: 0, drive: 0 } };
  assert.deepEqual(run([[0, resting], [60, resting]]), [[], []]);
  assert.deepEqual(run([[0, { fan: undefined }], [60, { fan: undefined }]]), [[], []]);
});

test('too hot after 30 s at the limit, over once 5 °C below it', () => {
  const result = run([[0, { temperature: 83 }], [15, { temperature: 83 }], [30, { temperature: 84.6 }], [45, { temperature: 77 }], [60, { temperature: 75 }]]);
  assert.deepEqual(result, [[], [], ['Too hot: 85 °C'], ['Too hot: 77 °C'], []]);
});

test('a short peak at the start is no alarm', () => {
  assert.deepEqual(run([[0, { temperature: 82.9 }], [15, { temperature: 73.6 }], [30, { temperature: 81 }]]), [[], [], []]);
});

test('slowed down by the heat counts as hot below the limit too, slowed down by low voltage does not', () => {
  const slowed = { temperature: 70, throttling: { underVoltage: false, slowed: true } };
  assert.deepEqual(run([[0, slowed], [30, slowed]])[1], ['Too hot: 70 °C, the CPU is slowed down']);
  const weak = { throttling: { underVoltage: true, slowed: true } };
  assert.deepEqual(run([[0, weak], [30, weak]])[1], ['The power supply is too weak: low voltage']);
});

test('low voltage at once, over after five minutes without', () => {
  const weak = { throttling: { underVoltage: true, slowed: false } };
  const result = run([[0, weak], [15, {}], [200, weak], [400, {}], [500, {}]]).map((problems) => problems.length);
  assert.deepEqual(result, [1, 1, 1, 1, 0]);
});

test('the storage at its limit, over once 2 % below it', () => {
  const at = (usedPercent: number) => ({ storage: { usedBytes: 1, totalBytes: 2, usedPercent } });
  assert.deepEqual(run([[0, at(89)], [15, at(90)], [30, at(89)], [45, at(88)]]), [[], ['The storage is 90 % full'], ['The storage is 89 % full'], []]);
});

test('limits from the settings, and each alarm can be switched off', () => {
  assert.equal(run([[0, { temperature: 66 }], [30, { temperature: 66 }]], { maxTemperature: 65 })[1]!.length, 1);
  const bad = {
    ...stopped, temperature: 90, throttling: { underVoltage: true, slowed: true }, storage: { usedBytes: 1, totalBytes: 1, usedPercent: 99 },
    readOnly: true, failedServices: ['docker'],
  };
  assert.equal(run([[0, bad], [30, bad]])[1]!.length, 6);
  assert.deepEqual(run([[0, bad], [30, bad]], { alarms: { fan: false, heat: false, power: false, storage: false, readOnly: false, services: false } })[1], []);
});

test('another Pi that is silent, for 3 minutes; what was about to be an alarm is forgotten', () => {
  const tracker = new AlarmTracker(config());
  tracker.update(readings({ ...stopped, at: 0 }));
  tracker.silent(15_000);
  tracker.silent(180_000);
  assert.deepEqual(tracker.problems, []);
  tracker.silent(195_000);
  assert.deepEqual(tracker.problems, ['It does not answer']);
  tracker.update(readings({ ...stopped, at: 210_000 }));
  assert.deepEqual(tracker.problems, []);

  const off = new AlarmTracker(config({ alarms: { offline: false } }));
  off.silent(0);
  off.silent(900_000);
  assert.deepEqual(off.problems, []);
});

test('a storage that can only be read, at once; a failed service after 30 s, until it runs again', () => {
  assert.deepEqual(run([[0, { readOnly: true }], [15, { readOnly: false }]]), [['The storage can only be read: it may be failing'], []]);
  const failed = (...failedServices: string[]) => ({ failedServices });
  assert.deepEqual(run([[0, failed('docker')], [15, failed('docker')], [30, failed('docker', 'deconz')], [45, failed()]]), [[], [], ['Failed: docker, deconz'], []]);
  assert.deepEqual(run([[0, failed('docker')], [15, failed()], [30, failed('docker')]]), [[], [], []]);
});
