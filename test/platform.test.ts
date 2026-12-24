/** The whole plugin as Homebridge starts it, on this machine and with another over SSH. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';

import * as hap from '@homebridge/hap-nodejs';
import type { API, PlatformAccessory, PlatformConfig } from 'homebridge';

import register from '../src/index.ts';
import { RaspberryMonitorPlatform } from '../src/platform.ts';
import { testLog } from './helpers.ts';
import { closeAll, sshServer } from './ssh.ts';

class Accessory extends hap.Accessory {
  context: Record<string, unknown> = {};
}

const stops: (() => void)[] = [];
after(() => {
  stops.forEach((stop) => stop());
  closeAll();
});

/** Starts the platform with *config* and what Homebridge has *cached*. */
function start(config: object, cached: Accessory[] = []) {
  const events = new EventEmitter();
  const registered: Accessory[] = [];
  const removed: Accessory[] = [];
  const updated: Accessory[] = [];
  const log = testLog();
  const api = {
    hap, platformAccessory: Accessory, on: events.on.bind(events),
    registerPlatformAccessories: (_plugin: string, _platform: string, accessories: Accessory[]) => registered.push(...accessories),
    unregisterPlatformAccessories: (_plugin: string, _platform: string, accessories: Accessory[]) => removed.push(...accessories),
    updatePlatformAccessories: (accessories: Accessory[]) => updated.push(...accessories),
  } as unknown as API;
  const platform = new RaspberryMonitorPlatform(log, { platform: 'RaspberryMonitor', ...config } as PlatformConfig, api);
  cached.forEach((accessory) => platform.configureAccessory(accessory as unknown as PlatformAccessory));
  events.emit('didFinishLaunching');
  const stop = () => void events.emit('shutdown');
  stops.push(stop);
  return { registered, removed, updated, log, stop };
}

/** Waits until *check* says so. */
async function until(check: () => boolean): Promise<void> {
  for (const end = Date.now() + 8000; !check(); await new Promise((resolve) => setTimeout(resolve, 20))) {
    assert.ok(Date.now() < end, `waited in vain for ${check}`);
  }
}

async function freePort(): Promise<{ port: number; free: () => Promise<void> }> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return { port: (server.address() as AddressInfo).port, free: () => new Promise((resolve) => server.close(() => resolve())) };
}

test('Homebridge is given the platform under its name', () => {
  const given: unknown[] = [];
  register({ registerPlatform: (...values: unknown[]) => given.push(...values) } as unknown as API);
  assert.deepEqual(given, ['homebridge-raspberry-monitor', 'RaspberryMonitor', RaspberryMonitorPlatform]);
});

test('without settings: this machine, added with its fan first, and taken from the cache the next time', async () => {
  const first = start({});
  await until(() => first.log.lines.length > 0);
  assert.equal(first.registered.length, 1);
  const [accessory] = first.registered;
  assert.equal(accessory!.displayName, 'Raspberry Pi');
  assert.ok(accessory!.services.some((service) => service.subtype === 'cpu'));
  first.stop();

  const gone = new Accessory('Attic', hap.uuid.generate('attic'));
  const second = start({}, [accessory!, gone]);
  await until(() => second.log.lines.length > 0);
  assert.deepEqual(second.registered, []);
  assert.deepEqual(second.removed, [gone], 'one no longer in the settings goes');
});

test('the dashboard: up while the plugin runs, gone after it', async () => {
  const { port, free } = await freePort();
  await free();
  const { log, stop } = start({ dashboard: true, dashboardPort: port });
  await until(() => log.lines.includes(`info: Dashboard on port ${port}`));
  const state = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
  assert.deepEqual(state.pis.map((pi: { name: string }) => pi.name), ['Raspberry Pi']);
  stop();
  await assert.rejects(fetch(`http://127.0.0.1:${port}/state`));
});

test('a port that is taken is said, and the plugin runs on without the dashboard', async () => {
  const { port, free } = await freePort();
  const { log, registered } = start({ dashboard: true, dashboardPort: port });
  await until(() => log.lines.some((line) => line.startsWith(`error: Dashboard: port ${port} cannot be used`)));
  assert.equal(registered.length, 1);
  await free();
});

test('no Pi, and one that cannot work, are said', () => {
  assert.deepEqual(start({ pis: [] }).log.lines, ['warn: No Raspberry Pi set up yet: add one in the settings']);
  const { log, registered } = start({ pis: [{ name: 'Attic', host: '192.168.1.30' }] });
  assert.equal(log.lines[0], 'error: Left out: Attic: no username');
  assert.deepEqual(registered, []);
});

test('another Pi: its host key is kept with the accessory, and one with another key is refused', async () => {
  const server = await sshServer();
  const { host, port, username, password } = server.target;
  const config = { pis: [{ name: 'Attic', host, port, username, password }] };
  const first = start(config);
  await until(() => first.log.lines.length > 0);
  const [accessory] = first.registered;
  assert.deepEqual(accessory!.context, { hostKey: server.key });
  assert.deepEqual(first.updated, [accessory], 'and saved once');
  first.stop();

  accessory!.context.hostKey = 'SHA256:other';
  const second = start(config, [accessory!]);
  await until(() => second.log.lines.length > 0);
  assert.match(second.log.lines[0]!, /^warn: Attic: could not be read: its host key is not the one known/);
  assert.deepEqual(second.updated, []);
});
