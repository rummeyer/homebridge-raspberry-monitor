import assert from 'node:assert/strict';
import test from 'node:test';

import { cpuLoad, firmwareRevision, readCpuTimes, readFan, readMemory, readNumber, readStorage, readSystem, readTemperature, readThrottled } from '../src/readings.ts';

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
