/**
 * The HomeKit side, against HAP-NodeJS itself, so the values are the ones
 * HomeKit sees.
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import * as hap from '@homebridge/hap-nodejs';
import type { API, PlatformAccessory } from 'homebridge';

import { isGenericName, PiAccessory } from '../src/accessory.ts';
import { PiMonitor } from '../src/monitor.ts';
import { config, fakePi, readings, testLog } from './helpers.ts';

const { Characteristic, Service } = hap;
const api = { hap } as unknown as API;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const platformAccessory = () => new hap.Accessory('Raspberry Pi', hap.uuid.generate('pi')) as unknown as PlatformAccessory;

function setUp(raw: Record<string, unknown> = {}, accessory = platformAccessory()) {
  const pi = { now: readings() };
  const log = testLog();
  const monitor = new PiMonitor(config(raw), log, fakePi(() => pi.now));
  new PiAccessory(api, accessory, monitor);
  return { pi, log, monitor, accessory };
}

const value = (accessory: PlatformAccessory, type: typeof Service.Switch, subtype: string, characteristic: typeof Characteristic.On) =>
  accessory.getServiceById(type, subtype)?.getCharacteristic(characteristic).value;

test('the readings reach their characteristics', async () => {
  const { accessory, monitor } = setUp();
  await monitor.poll();
  assert.deepEqual(accessory.services.filter((service) => service.subtype).map((service) => `${service.constructor.name}:${service.subtype}`).sort(), [
    'Fanv2:cpu', 'Fanv2:fan', 'Fanv2:memory', 'HumiditySensor:storage', 'LeakSensor:alarm', 'TemperatureSensor:temperature',
  ]);
  assert.equal(Number(value(accessory, Service.TemperatureSensor, 'temperature', Characteristic.CurrentTemperature)).toFixed(1), '59.9');
  assert.equal(value(accessory, Service.TemperatureSensor, 'temperature', Characteristic.StatusActive), true);
  assert.equal(value(accessory, Service.Fanv2, 'fan', Characteristic.Active), 1);
  assert.equal(value(accessory, Service.Fanv2, 'fan', Characteristic.RotationSpeed), 49);
  assert.equal(value(accessory, Service.Fanv2, 'cpu', Characteristic.RotationSpeed), 7);
  assert.equal(value(accessory, Service.Fanv2, 'memory', Characteristic.RotationSpeed), 31);
  assert.equal(value(accessory, Service.HumiditySensor, 'storage', Characteristic.CurrentRelativeHumidity), 61);
  assert.equal(value(accessory, Service.LeakSensor, 'alarm', Characteristic.LeakDetected), 0);
  assert.equal(accessory.getServiceById(Service.LeakSensor, 'alarm')!.getCharacteristic(Characteristic.ConfiguredName).value, 'Alarm');
  const info = accessory.getService(Service.AccessoryInformation)!;
  assert.equal(info.getCharacteristic(Characteristic.Model).value, 'Raspberry Pi 5 Model B Rev 1.0');
  assert.equal(info.getCharacteristic(Characteristic.FirmwareRevision).value, '12.0.0');
});

test('a stopped fan sets off the alarm, logged once, and it ends', async () => {
  const { accessory, monitor, pi, log } = setUp();
  for (const second of [1, 16, 31, 46]) {
    pi.now = readings({ at: second * 1000, fan: { rpm: 0, drive: 100 } });
    await monitor.poll();
  }
  assert.equal(value(accessory, Service.LeakSensor, 'alarm', Characteristic.LeakDetected), 1);
  assert.equal(value(accessory, Service.Fanv2, 'fan', Characteristic.Active), 0);
  pi.now = readings({ at: 61_000 });
  await monitor.poll();
  assert.equal(value(accessory, Service.LeakSensor, 'alarm', Characteristic.LeakDetected), 0);
  assert.deepEqual(log.lines, [
    'info: Raspberry Pi: Raspberry Pi 5 Model B Rev 1.0, 59.9 °C, fan at 0 rpm', 'warn: Raspberry Pi: alarm: The fan does not turn', 'info: Raspberry Pi: alarm over',
  ]);
});

test('without a fan there is no Fan, also not one from before', async () => {
  const { accessory, monitor, pi } = setUp();
  await monitor.poll();
  assert.ok(accessory.getServiceById(Service.Fanv2, 'fan'));
  pi.now = readings({ fan: undefined });
  await monitor.poll();
  assert.equal(accessory.getServiceById(Service.Fanv2, 'fan'), undefined);
});

test('what is switched off in the settings is not there, and is removed from a cached accessory', async () => {
  const first = setUp();
  await first.monitor.poll();
  const { accessory, monitor } = setUp({ sensors: { fan: false, cpu: false, alarm: false } }, first.accessory);
  await monitor.poll();
  assert.equal(accessory.getServiceById(Service.Fanv2, 'fan'), undefined);
  assert.equal(accessory.getServiceById(Service.Fanv2, 'cpu'), undefined);
  assert.equal(accessory.getServiceById(Service.LeakSensor, 'alarm'), undefined);
  assert.ok(accessory.getServiceById(Service.Fanv2, 'memory'));
});

test('a fan someone tapped goes back', async () => {
  const { accessory, monitor } = setUp();
  await monitor.poll();
  const active = accessory.getServiceById(Service.Fanv2, 'cpu')!.getCharacteristic(Characteristic.Active);
  await active.handleSetRequest(0);
  assert.equal(active.value, 0);
  await wait(1100);
  assert.equal(active.value, 1);
});

test('a machine without a temperature says so, and the sensor is not active', async () => {
  const { accessory, monitor, pi, log } = setUp();
  pi.now = { at: 1 };
  monitor.start(60_000);
  await monitor.poll();
  await wait(0);
  monitor.stop();
  assert.equal(value(accessory, Service.TemperatureSensor, 'temperature', Characteristic.StatusActive), false);
  assert.match(log.lines[0]!, /^warn: Raspberry Pi: no CPU temperature/);
});

test('while a Pi does not answer: the sensors are not active and keep their values, the loads stop, and after a while the alarm goes off', async () => {
  const clock = { now: 0, up: true };
  const log = testLog();
  const monitor = new PiMonitor(config(), log, fakePi(() => (clock.up ? readings({ at: clock.now }) : Promise.reject(new Error('no route')))), () => clock.now);
  const accessory = platformAccessory();
  new PiAccessory(api, accessory, monitor);
  await monitor.poll();
  clock.up = false;
  clock.now = 15_000;
  await monitor.poll();
  assert.equal(value(accessory, Service.TemperatureSensor, 'temperature', Characteristic.StatusActive), false);
  assert.equal(Math.round(Number(value(accessory, Service.TemperatureSensor, 'temperature', Characteristic.CurrentTemperature))), 60);
  assert.equal(value(accessory, Service.Fanv2, 'cpu', Characteristic.Active), 0);
  assert.equal(value(accessory, Service.LeakSensor, 'alarm', Characteristic.LeakDetected), 0);
  clock.now = 195_000;
  await monitor.poll();
  assert.equal(value(accessory, Service.LeakSensor, 'alarm', Characteristic.LeakDetected), 1);
  clock.up = true;
  clock.now = 210_000;
  await monitor.poll();
  assert.equal(value(accessory, Service.LeakSensor, 'alarm', Characteristic.LeakDetected), 0);
  assert.equal(value(accessory, Service.TemperatureSensor, 'temperature', Characteristic.StatusActive), true);
  assert.deepEqual(log.lines.slice(1), [
    'warn: Raspberry Pi: could not be read: no route', 'warn: Raspberry Pi: alarm: It does not answer', 'info: Raspberry Pi: answers again', 'info: Raspberry Pi: alarm over',
  ]);
});

test('a name the Home app gives by type is put back, at once and at the next start; one the user gives stays', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const accessory = platformAccessory();
  const monitor = new PiMonitor(config(), testLog(), fakePi(() => readings()));
  new PiAccessory(api, accessory, monitor);
  await monitor.poll();
  const name = (type: typeof Service.Fanv2, subtype: string) => accessory.getServiceById(type, subtype)!.getCharacteristic(Characteristic.ConfiguredName);
  assert.equal(name(Service.Fanv2, 'fan').value, 'Fan Speed');
  await name(Service.Fanv2, 'cpu').handleSetRequest('Ventilator 2');
  await name(Service.Fanv2, 'memory').handleSetRequest('RAM');
  t.mock.timers.tick(1000);
  assert.equal(name(Service.Fanv2, 'cpu').value, 'CPU');
  assert.equal(name(Service.Fanv2, 'memory').value, 'RAM');

  name(Service.LeakSensor, 'alarm').updateValue('Lecksensor');
  new PiAccessory(api, accessory, new PiMonitor(config(), testLog(), fakePi(() => readings())));
  assert.equal(name(Service.LeakSensor, 'alarm').value, 'Alarm');
  assert.equal(name(Service.Fanv2, 'memory').value, 'RAM');
});

test('only names by type are generic', () => {
  for (const name of ['Fan', 'Ventilator 3', 'Temperatursensor', 'Leak Sensor']) {
    assert.equal(isGenericName(name), true, name);
  }
  for (const name of ['CPU', 'Fan Speed', 'Ventilator Pi', 'Alarm', '', undefined]) {
    assert.equal(isGenericName(name), false, String(name));
  }
});

test('waiting updates occupy their sensor, and switched off it goes', async () => {
  const accessory = platformAccessory();
  const pi = fakePi(() => readings(), { updates: async () => 3 });
  const monitor = new PiMonitor(config({ sensors: { updates: true } }), testLog(), pi);
  new PiAccessory(api, accessory, monitor);
  await monitor.poll();
  await new Promise(setImmediate);
  assert.equal(value(accessory, Service.OccupancySensor, 'updates', Characteristic.OccupancyDetected), 1);
  new PiAccessory(api, accessory, new PiMonitor(config(), testLog(), pi));
  assert.equal(accessory.getServiceById(Service.OccupancySensor, 'updates'), undefined);
});

test('the switches of earlier versions, for Restart and scripts, go', () => {
  const accessory = platformAccessory();
  accessory.addService(Service.Switch, 'Restart', 'restart');
  accessory.addService(Service.Switch, 'Update', 'script:Update');
  setUp({ sensors: { restart: true }, scripts: [{ name: 'Update', command: 'x' }] }, accessory);
  assert.equal(accessory.services.some((service) => service.UUID === Service.Switch.UUID), false);
});

test('nobody asks for updates unless the sensor is on', async () => {
  const monitor = new PiMonitor(config(), testLog(), fakePi(() => readings(), { updates: async () => assert.fail('asked') }));
  await monitor.poll();
  assert.equal(monitor.updates, undefined);
});

test('the main part is the fan, without one the CPU load, and only ever one', async () => {
  const main = (accessory: ReturnType<typeof platformAccessory>) => accessory.services.filter((service) => service.isPrimaryService).map((service) => service.subtype);
  const pi = { now: readings({ fan: undefined }) };
  const accessory = platformAccessory();
  const monitor = new PiMonitor(config(), testLog(), fakePi(() => pi.now));
  new PiAccessory(api, accessory, monitor);
  await monitor.poll();
  assert.deepEqual(main(accessory), ['cpu']);
  pi.now = readings();
  await monitor.poll();
  assert.deepEqual(main(accessory), ['fan']);
});

test('the fan comes first in a new accessory, and one that has none is not given it at each start', async () => {
  const order = (accessory: ReturnType<typeof platformAccessory>) => accessory.services.slice(1).map((service) => service.subtype);
  const accessory = platformAccessory();
  const start = () => new PiMonitor(config(), testLog(), fakePi(() => readings({ fan: undefined })));
  const monitor = start();
  new PiAccessory(api, accessory, monitor);
  assert.deepEqual(order(accessory), ['fan', 'cpu', 'memory', 'temperature', 'alarm', 'storage']);
  await monitor.poll();
  assert.deepEqual(order(accessory), ['cpu', 'memory', 'temperature', 'alarm', 'storage']);
  new PiAccessory(api, accessory, start());
  assert.equal(order(accessory).includes('fan'), false);
});

test('a Pi that has never answered: its sensors are not active, the reason is logged once', async () => {
  const log = testLog();
  const monitor = new PiMonitor(config(), log, fakePi(() => Promise.reject(new Error('no route'))));
  const accessory = platformAccessory();
  new PiAccessory(api, accessory, monitor);
  await monitor.poll();
  await monitor.poll();
  assert.equal(value(accessory, Service.TemperatureSensor, 'temperature', Characteristic.StatusActive), false);
  assert.equal(value(accessory, Service.HumiditySensor, 'storage', Characteristic.StatusActive), false);
  assert.deepEqual(log.lines, ['warn: Raspberry Pi: could not be read: no route']);
  assert.equal(monitor.snapshot().readings, undefined);
});

test('a failed service and a storage that can only be read set off the alarm in HomeKit', async () => {
  for (const wrong of [{ failedServices: ['docker'] }, { readOnly: true }]) {
    const { accessory, monitor, pi } = setUp();
    for (const at of [1000, 31_000]) {
      pi.now = readings({ ...wrong, at });
      await monitor.poll();
    }
    assert.equal(value(accessory, Service.LeakSensor, 'alarm', Characteristic.LeakDetected), 1);
  }
});

test('updates: asked once an hour, and what was known stays when asking fails', async () => {
  const clock = { now: 0, asked: 0, works: true };
  const pi = fakePi(() => readings(), {
    updates: async () => {
      clock.asked += 1;
      return clock.works ? 3 : Promise.reject(new Error('apt is busy'));
    },
  });
  const accessory = platformAccessory();
  const monitor = new PiMonitor(config({ sensors: { updates: true } }), testLog(), pi, () => clock.now);
  new PiAccessory(api, accessory, monitor);
  const poll = async (now: number) => {
    clock.now = now;
    await monitor.poll();
    await wait(0);
  };
  await poll(0);
  await poll(3_599_000);
  assert.equal(clock.asked, 1);
  clock.works = false;
  await poll(3_600_000);
  assert.equal(clock.asked, 2);
  assert.equal(monitor.updates, 3);
  assert.equal(value(accessory, Service.OccupancySensor, 'updates', Characteristic.OccupancyDetected), 1);
});

test('no updates: the sensor is there, and not occupied', async () => {
  const accessory = platformAccessory();
  const monitor = new PiMonitor(config({ sensors: { updates: true } }), testLog(), fakePi(() => readings(), { updates: async () => 0 }));
  new PiAccessory(api, accessory, monitor);
  await monitor.poll();
  await wait(0);
  assert.equal(value(accessory, Service.OccupancySensor, 'updates', Characteristic.OccupancyDetected), 0);
});

test('readings never overlap, come at their interval, and end when stopped', async () => {
  let reads = 0;
  let closed = false;
  const monitor = new PiMonitor(config(), testLog(), fakePi(async () => {
    reads += 1;
    await wait(5);
    return readings();
  }, { close: () => void (closed = true) }));
  await Promise.all([monitor.poll(), monitor.poll()]);
  assert.equal(reads, 1);
  monitor.start(20);
  await wait(100);
  monitor.stop();
  assert.ok(reads >= 3, String(reads));
  assert.equal(closed, true);
  await wait(30);
  const after = reads;
  await wait(60);
  assert.equal(reads, after);
});
