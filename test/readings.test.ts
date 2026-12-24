import assert from 'node:assert/strict';
import test from 'node:test';

import {
  cpuLoad, firmwareRevision, networkSpeed, readClock, readCpuTimes, readFailed, readFan, readMemory, readNumber, readReadOnly, readStorage, readSystem, readTemperature, readThrottled, readTraffic, readUptime, readWatts,
} from '../src/readings.ts';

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

test('the network: all cards together, nothing across a restart', () => {
  const before = readTraffic('1000 500\n0 0\n', 100);
  assert.deepEqual(networkSpeed(before, readTraffic('2000 500\n1000 0\n', 110)), { down: 1600, up: 0 });
  assert.equal(networkSpeed(before, readTraffic('10 10\n', 5)), undefined);
  assert.equal(networkSpeed(before, readTraffic('10 10\n', 200)), undefined);
  assert.equal(networkSpeed(undefined, before), undefined);
  assert.equal(readTraffic('', 100), undefined);
});

test('the storage read-only: the last / counts, and only the option itself', () => {
  assert.equal(readReadOnly('/dev/sda2 / ext4 ro,noatime 0 0\n'), true);
  assert.equal(readReadOnly('rootfs / rootfs ro 0 0\n/dev/sda2 / ext4 rw,errors=remount-ro 0 0\n'), false);
  assert.equal(readReadOnly('/dev/sr0 /media iso9660 ro 0 0\n'), undefined);
});

test('failed services by name, none of them, and no systemd', () => {
  assert.deepEqual(readFailed('docker.service loaded failed failed Docker\nfoo@1.service loaded failed failed Foo\n@ok\n'), ['docker', 'foo@1']);
  assert.deepEqual(readFailed('@ok\n'), []);
  assert.equal(readFailed(''), undefined);
});

test('the power draw: only a Pi 5 says so', () => {
  assert.equal(readWatts('  A_A current(0)=1.5A\n  B_A current(1)=2A\n  A_V volt(8)=2V\n  B_V volt(9)=0.5V\n  EXT5V_V volt(24)=5.1V\n'), 4);
  assert.equal(readWatts('error=1 error_msg="Command not registered"'), undefined);
});

test('files that are missing are undefined, never an error', () => {
  for (const reader of [readClock, readCpuTimes, readFailed, readMemory, readReadOnly, readSystem, readTemperature, readThrottled, readUptime, readWatts] as ((text: string | undefined) => unknown)[]) {
    assert.deepEqual(reader(undefined) ?? {}, {}, reader.name);
  }
  assert.equal(readTraffic(undefined, 1), undefined);
  assert.equal(readTraffic('1 1', undefined), undefined);
  assert.equal(readClock('1500000', undefined), undefined);
});

test('the memory: swap only where there is some', () => {
  const memory = 'MemTotal: 1000 kB\nMemAvailable: 750 kB\n';
  assert.deepEqual(readMemory(memory), { memory: 25, memoryBytes: 1_024_000, swapBytes: undefined });
  assert.equal(readMemory(`${memory}SwapTotal: 0 kB\nSwapFree: 0 kB\n`).swapBytes, undefined);
  assert.equal(readMemory(`${memory}SwapTotal: 100 kB\n`).swapBytes, 0);
  assert.equal(readMemory(`${memory}SwapTotal: 100 kB\nSwapFree: 40 kB\n`).swapBytes, 60 * 1024);
});

test('the versions HomeKit takes', () => {
  assert.equal(firmwareRevision('Debian 12.5'), '12.5.0');
  assert.equal(firmwareRevision('Arch Linux'), undefined);
});
