import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';

import { Pi } from '../src/pi.ts';
import { cpuLoad, firmwareRevision, readCpuTimes, readFan, readMemory, readNumber, readStorage, readSystem, readTemperature, readThrottled } from '../src/readings.ts';
import { FILES, piFiles, STATFS } from './helpers.ts';

test('a Raspberry Pi 5, read from its files', async () => {
  const root = piFiles();
  const pi = new Pi({ root, vcgencmd: async () => 'throttled=0xe0000\n', statfs: async () => STATFS, now: () => 42 });
  const first = await pi.read();
  assert.equal(first.cpu, undefined, 'the load needs two readings');
  piFiles({ '/proc/stat': 'cpu  17862 0 3836 208967 27511 0 140 0 0 0\n' }, root);
  const { storage, ...second } = await pi.read();
  assert.deepEqual(second, {
    model: 'Raspberry Pi 5 Model B Rev 1.0',
    serial: '00000000deadbeef',
    system: 'Debian GNU/Linux 12 (bookworm)',
    uptimeSeconds: 7345.12,
    temperature: 59.9,
    fan: { rpm: 3814, drive: 49 },
    cpu: 25,
    memory: 31,
    memoryBytes: 8256448 * 1024,
    throttling: { underVoltage: false, slowed: false },
    at: 42,
  });
  assert.equal(storage?.usedPercent, 61);
  rmSync(root, { recursive: true });
});

test('without a fan, without vcgencmd, or not a Pi at all: undefined, not an error', async () => {
  const { '/sys/class/hwmon/hwmon1/name': _fan, ...noFan } = FILES;
  const root = piFiles(noFan);
  const read = await new Pi({ root, vcgencmd: async () => undefined, statfs: async () => STATFS }).read();
  assert.equal(read.fan, undefined);
  assert.deepEqual(read.throttling, { underVoltage: false, slowed: false }, 'the kernel still tells the voltage');
  rmSync(root, { recursive: true });

  const nothing = await new Pi({ root: '/nowhere', vcgencmd: async () => undefined, statfs: async () => Promise.reject(new Error('no')) }).read();
  assert.equal(nothing.temperature, undefined);
  assert.equal(nothing.throttling, undefined);
  assert.equal(nothing.storage, undefined);
});

test('a dip in the voltage between two readings is not missed', async () => {
  const root = piFiles({ ...FILES, '/sys/class/hwmon/hwmon3/in0_lcrit_alarm': '1\n' });
  const read = await new Pi({ root, vcgencmd: async () => 'throttled=0x0\n', statfs: async () => STATFS }).read();
  assert.equal(read.throttling?.underVoltage, true);
  rmSync(root, { recursive: true });
});

test('the throttling bits: what is so now, not what was', () => {
  assert.deepEqual(readThrottled('throttled=0xe0006\n'), { underVoltage: false, slowed: true });
  assert.deepEqual(readThrottled('throttled=0xe0008\n'), { underVoltage: false, slowed: false });
  assert.deepEqual(readThrottled('throttled=0x50005\n'), { underVoltage: true, slowed: true });
  assert.deepEqual(readThrottled('throttled=0xe0000'), { underVoltage: false, slowed: false });
  assert.equal(readThrottled('VCHI initialization failed'), undefined);
});

test('a stopped fan is a fan at 0, no fan is undefined', () => {
  assert.deepEqual(readFan('0\n', '255\n'), { rpm: 0, drive: 100 });
  assert.equal(readFan(undefined, undefined), undefined);
});

test('small readers', () => {
  assert.equal(readNumber(''), undefined);
  assert.equal(readNumber('x'), undefined);
  assert.equal(readTemperature('86200'), 86.2);
  assert.equal(readSystem('PRETTY_NAME=Alpine\n'), 'Alpine');
  assert.equal(firmwareRevision('Debian GNU/Linux 12 (bookworm)'), '12.0.0');
  assert.equal(firmwareRevision('Ubuntu 24.04.1 LTS'), '24.04.1');
  assert.equal(firmwareRevision(undefined), undefined);
  assert.deepEqual(readMemory('nothing'), {});
  assert.equal(readCpuTimes('intr 1'), undefined);
  assert.equal(cpuLoad({ busy: 5, total: 10 }, { busy: 5, total: 10 }), undefined);
  assert.equal(readStorage({ bsize: 1, blocks: 0, bfree: 0, bavail: 0 }), undefined);
});
