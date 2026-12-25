/**
 * The script itself, run by this machine's `sh` on a folder with a Raspberry
 * Pi 5's files — directly, and over SSH to a server in this process.
 */
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';

import { parts, Pi } from '../src/pi.ts';
import { LocalShell, REFUSED_MS } from '../src/shell.ts';
import type { Shell } from '../src/shell.ts';
import { FILES, piFiles } from './helpers.ts';
import { closeAll, known, password, shellTo, sshServer } from './ssh.ts';

const folders: string[] = [];
after(() => {
  closeAll();
  folders.forEach((folder) => rmSync(folder, { recursive: true }));
});

function files(content = FILES): string {
  const root = piFiles(content);
  folders.push(root);
  return root;
}

/** Puts commands of the tests' own before the real ones. */
const bin = mkdtempSync(join(tmpdir(), 'raspberry-monitor-bin-'));
folders.push(bin);
function command(name: string, script: string): void {
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
}
command('vcgencmd', `case "$1" in
get_throttled) echo throttled=0xe0006 ;;
pmic_read_adc) echo "   VDD_CORE_A current(7)=2.00000000A"; echo "   VDD_CORE_V volt(15)=0.90000000V"; echo "     EXT5V_V volt(24)=5.14292000V" ;;
esac`);
command('systemctl', 'echo "broken.service loaded failed failed Something broken"');
// Not every system's stat knows a file system's size the way Linux's does: macOS's does not.
command('stat', '[ "$1 $2" = "-f -c" ] && echo "4096 1000 400 300"');
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

const HEALTHY = {
  model: 'Raspberry Pi 5 Model B Rev 1.0',
  serial: '00000000deadbeef',
  system: 'Debian GNU/Linux 12 (bookworm)',
  uptimeSeconds: 7355.12,
  temperature: 59.9,
  fan: { rpm: 3814, drive: 49 },
  cpu: 25,
  memory: 31,
  memoryBytes: 8256448 * 1024,
  swapBytes: 97280 * 1024,
  throttling: { underVoltage: false, slowed: true },
  clock: { now: 1500, max: 2400 },
  watts: 1.8,
  network: { down: 8_000_000, up: 800_000 },
  storage: { usedBytes: 600 * 4096, totalBytes: 1000 * 4096, usedPercent: 67 },
  readOnly: false,
  failedServices: ['broken'],
  at: 42,
};

async function readsAll(shell: Shell): Promise<void> {
  const root = files();
  const pi = new Pi(shell, { root, now: () => 42 });
  const first = await pi.read();
  assert.deepEqual([first.cpu, first.network], [undefined, undefined], 'the load and the traffic need two readings');
  piFiles({
    '/proc/stat': 'cpu  17862 0 3836 208967 27511 0 140 0 0 0\n', '/proc/uptime': '7355.12 1\n',
    '/sys/class/net/eth0/statistics/rx_bytes': '11000000\n', '/sys/class/net/eth0/statistics/tx_bytes': '1500000\n',
  }, root);
  assert.deepEqual(await pi.read(), HEALTHY);
}

test('a Raspberry Pi 5, read on this machine', () => readsAll(new LocalShell()));

test('without a fan, or not a Pi at all: undefined, not an error', async () => {
  const { '/sys/class/hwmon/hwmon1/name': _fan, ...noFan } = FILES;
  assert.equal((await new Pi(new LocalShell(), { root: files(noFan) }).read()).fan, undefined);
  const nothing = await new Pi(new LocalShell(), { root: files({ '/x': '' }) }).read();
  assert.equal(nothing.temperature, undefined);
  assert.equal(nothing.model, undefined);
  assert.deepEqual([nothing.clock, nothing.network, nothing.readOnly, nothing.swapBytes], [undefined, undefined, undefined, undefined]);
});

test('a dip in the voltage between two readings is not missed', async () => {
  const root = files({ ...FILES, '/sys/class/hwmon/hwmon3/in0_lcrit_alarm': '1\n' });
  assert.equal((await new Pi(new LocalShell(), { root }).read()).throttling?.underVoltage, true);
});

test('a greeting before the first part is left out', () => {
  assert.deepEqual(parts('Welcome!\n\n@@ a\n1\n@@ b\n'), { a: '1\n', b: '' });
});

test('one shell for both, or another for what takes long: both are closed', () => {
  const closed: string[] = [];
  const shell = (name: string): Shell => ({ run: async () => '', close: () => void closed.push(name) });
  new Pi(shell('quick'), { slow: shell('slow') }).close();
  assert.deepEqual(closed, ['quick', 'slow']);
});

test('a command that fails on this machine is an error', async () => {
  const local = new LocalShell();
  await assert.rejects(local.run('exit 3'), { message: 'the command ended with 3' });
  await assert.rejects(local.run('sleep 5', 100), { message: 'no answer within 0.1 s' });
  await assert.rejects(local.run('kill -9 $$'), { message: 'the command was ended by SIGKILL' });
  await assert.rejects(local.run('head -c 17000000 /dev/zero'), { message: 'stdout maxBuffer length exceeded' });
});

test('updates waiting: counted with apt, unknown without', async () => {
  const pi = new Pi(new LocalShell());
  command('apt-get', 'echo "Inst a [1] (2)"; echo "Inst b [1] (2)"; echo "Conf a"');
  assert.equal(await pi.updates(), 2);
  command('apt-get', 'echo "0 upgraded"');
  assert.equal(await pi.updates(), 0);
  command('apt-get', 'exit 127');
  assert.equal(await pi.updates(), undefined);
});

// ---- Over SSH ---------------------------------------------------------------

test('over SSH: the same readings, over one connection, and the host key is remembered', async () => {
  const server = await sshServer();
  const host = known();
  await readsAll(shellTo(server.target, host));
  assert.equal(server.logins, 1);
  assert.equal(host.hostKey, server.key);
});

test('over SSH: another host key is refused before the password is sent, one entered in the settings is taken', async () => {
  const server = await sshServer();
  const host = known('SHA256:other');
  await assert.rejects(shellTo(server.target, host).run('true'), (error: Error) => error.message.includes(server.key));
  assert.equal(server.logins, 0);
  assert.equal(host.hostKey, 'SHA256:other');
  await shellTo({ ...server.target, hostKey: server.key }, host).run('true');
  assert.equal(host.hostKey, server.key);
});

test('over SSH: a refused login is not tried again for a while', async () => {
  const server = await sshServer();
  const clock = { now: 0 };
  const shell = shellTo({ ...server.target, username: 'nobody' }, known(), () => clock.now);
  await assert.rejects(shell.run('true'), /refused the login/);
  await assert.rejects(shell.run('true'), /refused the login/);
  assert.equal(server.logins, 1);
  clock.now = REFUSED_MS;
  await assert.rejects(shell.run('true'), /refused the login/);
  assert.equal(server.logins, 2);
});

test('over SSH: a lost connection fails the reading, and the next command connects anew', async () => {
  const server = await sshServer();
  const shell = shellTo(server.target);
  const pi = new Pi(shell);
  server.drop = true;
  await assert.rejects(pi.read(), /connection was/);
  server.drop = false;
  assert.equal(await shell.run('echo back'), 'back\n');
});

test('over SSH: nobody there, and a key that cannot be read', async () => {
  await assert.rejects(shellTo({ host: '127.0.0.1', port: 1, username: 'pi', password, privateKey: '', hostKey: '' }).run('true'), /ECONNREFUSED/);
  await assert.rejects(shellTo({ host: '127.0.0.1', port: 1, username: 'pi', privateKey: '/nowhere', hostKey: '' }).run('true'), /private key \/nowhere/);
});

test('over SSH: a private key in place of the password; one that is none is said', async () => {
  const server = await sshServer();
  const folder = files({ '/key': server.clientKey, '/wrong': 'not a key' });
  const target = { ...server.target };
  delete target.password;
  assert.equal(await shellTo({ ...target, privateKey: `${folder}/key` }).run('echo in'), 'in\n');
  await assert.rejects(shellTo({ ...target, privateKey: `${folder}/wrong` }).run('true'), /key/i);
});

test('over SSH: a command that fails, is not taken, or gets no answer', async () => {
  const server = await sshServer();
  const shell = shellTo(server.target);
  await assert.rejects(shell.run('exit 3'), /the command ended with 1/);
  server.refuse = true;
  await assert.rejects(shell.run('true'), /exec/);
  server.refuse = false;
  await assert.rejects(shell.run('sleep 2', 200), /no answer within 0.2 s/);
  assert.equal(await shell.run('echo back'), 'back\n', 'on a new connection');
  assert.equal(server.logins, 2);
});

test('over SSH: closed, it ends the connection, and a command after that makes a new one', async () => {
  const server = await sshServer();
  const shell = shellTo(server.target);
  shell.close();
  await shell.run('true');
  shell.close();
  await shell.run('true');
  assert.equal(server.logins, 2);
});
