/**
 * The script itself, run by this machine's `sh` on a folder with a Raspberry
 * Pi 5's files — directly, and over SSH to a server in this process.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';

import ssh2 from 'ssh2';

import { NOT_ALLOWED, NOT_ALLOWED_SCRIPT, parts, Pi } from '../src/pi.ts';
import { fingerprint, LocalShell, REFUSED_MS, SshShell } from '../src/shell.ts';
import type { KnownHost, Shell, SshTarget } from '../src/shell.ts';
import { FILES, piFiles } from './helpers.ts';

const folders: string[] = [];
const closing: (() => void)[] = [];
after(() => {
  closing.forEach((close) => close());
  folders.forEach((folder) => rmSync(folder, { recursive: true }));
});

function files(content = FILES): string {
  const root = piFiles(content);
  folders.push(root);
  return root;
}

/** Puts a `vcgencmd` and a `sudo` before the real ones; that sudo only notes what it was asked. */
const bin = mkdtempSync(join(tmpdir(), 'raspberry-monitor-bin-'));
folders.push(bin);
function command(name: string, script: string): void {
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
}
command('vcgencmd', 'echo throttled=0xe0006');
command('sudo', 'exit 1');
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

const HEALTHY = {
  model: 'Raspberry Pi 5 Model B Rev 1.0',
  serial: '00000000deadbeef',
  system: 'Debian GNU/Linux 12 (bookworm)',
  uptimeSeconds: 7345.12,
  temperature: 59.9,
  fan: { rpm: 3814, drive: 49 },
  cpu: 25,
  memory: 31,
  memoryBytes: 8256448 * 1024,
  throttling: { underVoltage: false, slowed: true },
  at: 42,
};

async function readsAll(shell: Shell): Promise<void> {
  const root = files();
  const pi = new Pi(shell, { root, now: () => 42 });
  assert.equal((await pi.read()).cpu, undefined, 'the load needs two readings');
  piFiles({ '/proc/stat': 'cpu  17862 0 3836 208967 27511 0 140 0 0 0\n' }, root);
  const { storage, ...read } = await pi.read();
  assert.deepEqual(read, HEALTHY);
  assert.ok(storage && storage.usedPercent >= 0 && storage.usedPercent <= 100 && storage.totalBytes > 0);
}

test('a Raspberry Pi 5, read on this machine', () => readsAll(new LocalShell()));

test('without a fan, or not a Pi at all: undefined, not an error', async () => {
  const { '/sys/class/hwmon/hwmon1/name': _fan, ...noFan } = FILES;
  assert.equal((await new Pi(new LocalShell(), { root: files(noFan) }).read()).fan, undefined);
  const nothing = await new Pi(new LocalShell(), { root: files({ '/x': '' }) }).read();
  assert.equal(nothing.temperature, undefined);
  assert.equal(nothing.model, undefined);
});

test('a dip in the voltage between two readings is not missed', async () => {
  const root = files({ ...FILES, '/sys/class/hwmon/hwmon3/in0_lcrit_alarm': '1\n' });
  assert.equal((await new Pi(new LocalShell(), { root }).read()).throttling?.underVoltage, true);
});

test('a greeting before the first part is left out', () => {
  assert.deepEqual(parts('Welcome!\n\n@@ a\n1\n@@ b\n'), { a: '1\n', b: '' });
});

test('restarting: refused says how to allow it, allowed asks sudo for that one command, a password goes to its stdin', async () => {
  const noted = join(bin, 'noted');
  command('sudo', 'exit 1');
  const pi = new Pi(new LocalShell());
  assert.equal(await pi.mayRestart(), false);
  await assert.rejects(pi.restart(), { message: NOT_ALLOWED });
  command('sudo', `printf "%s\\n" "$*" > ${noted}; cat >> ${noted}`);
  assert.equal(await pi.mayRestart(), true);
  const { readFileSync } = await import('node:fs');
  await pi.restart();
  assert.equal(readFileSync(noted, 'utf8'), '-n shutdown -r now\n');
  await new Pi(new LocalShell(), { password: "it's" }).restart();
  assert.equal(readFileSync(noted, 'utf8'), "-S -p  shutdown -r now\nit's\n");
});

const script = (command: string, sudo = false) => ({ name: 'Test', command, sudo });

async function runsScripts(shell: Shell): Promise<void> {
  const pi = new Pi(shell);
  await pi.run(script("echo a; echo 'b c' # and a comment"));
  await assert.rejects(pi.run(script('echo first; echo "No space left" >&2; exit 3')), { message: 'No space left' });
  await assert.rejects(pi.run(script('exit 3')), { message: 'it ended with 3' });
}

test('a script fails with the last line it wrote', () => runsScripts(new LocalShell()));

test('a script with sudo: just that command, the password only over stdin, and what to do without the right', async () => {
  const { readFileSync } = await import('node:fs');
  const noted = join(bin, 'noted');
  command('sudo', `printf "%s\\n" "$*" > ${noted}; cat >> ${noted}`);
  await new Pi(new LocalShell()).run(script('systemctl start x.service', true));
  assert.equal(readFileSync(noted, 'utf8'), '-n systemctl start x.service\n');
  await new Pi(new LocalShell(), { password: "it's" }).run(script('systemctl start x.service', true));
  assert.equal(readFileSync(noted, 'utf8'), "-S -p  systemctl start x.service\nit's\n");
  command('sudo', 'echo "sudo: a password is required" >&2; exit 1');
  await assert.rejects(new Pi(new LocalShell()).run(script('x', true)), { message: NOT_ALLOWED_SCRIPT });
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

/** The one the server takes. */
const password = 'hunter2';

interface Server {
  target: SshTarget;
  key: string;
  logins: number;
  /** Ends the connection instead of answering a command, as a Pi going down does. */
  drop: boolean;
}

async function sshServer(): Promise<Server> {
  const pair = ssh2.utils.generateKeyPairSync('ed25519');
  const parsed = ssh2.utils.parseKey(pair.public) as { getPublicSSH(): Buffer };
  const state: Server = {
    target: { host: '127.0.0.1', port: 0, username: 'pi', password, privateKey: '', hostKey: '' },
    key: fingerprint(parsed.getPublicSSH()), logins: 0, drop: false,
  };
  const server = new ssh2.Server({ hostKeys: [pair.private] }, (client) => {
    client.on('error', () => undefined);
    client.on('authentication', (context) => {
      if (context.method === 'password') {
        state.logins += 1;
        if (context.username === 'pi' && context.password === password) {
          context.accept();
          return;
        }
      }
      context.reject(['password']);
    });
    client.on('session', (accept) => {
      accept().on('exec', (acceptExec, _reject, info) => {
        const stream = acceptExec();
        if (state.drop) {
          client.end();
          return;
        }
        const child = execFile('sh', ['-c', info.command], (error, stdout) => {
          stream.write(stdout);
          stream.exit(error ? 1 : 0);
          stream.end();
        });
        stream.pipe(child.stdin!);
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  state.target.port = (server.address() as AddressInfo).port;
  closing.push(() => server.close());
  return state;
}

function known(hostKey?: string): KnownHost & { hostKey?: string } {
  const host = { hostKey, get: () => host.hostKey, set: (key: string) => void (host.hostKey = key) };
  return host;
}

function shellTo(target: SshTarget, host = known(), now?: () => number): SshShell {
  const shell = new SshShell(target, host, now);
  closing.push(() => shell.close());
  return shell;
}

test('over SSH: the same readings, over one connection, and the host key is remembered', async () => {
  const server = await sshServer();
  const host = known();
  await readsAll(shellTo(server.target, host));
  assert.equal(server.logins, 1);
  assert.equal(host.hostKey, server.key);
});

test('over SSH: scripts', async () => runsScripts(shellTo((await sshServer()).target)));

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

test('over SSH: a restart that cuts the connection is one that worked, and the next command connects anew', async () => {
  const server = await sshServer();
  const shell = shellTo(server.target);
  const pi = new Pi(shell, { password });
  server.drop = true;
  await pi.restart();
  await assert.rejects(pi.read(), /connection was/);
  server.drop = false;
  assert.equal(await shell.run('echo back'), 'back\n');
});

test('over SSH: nobody there, and a key that cannot be read', async () => {
  await assert.rejects(shellTo({ host: '127.0.0.1', port: 1, username: 'pi', password, privateKey: '', hostKey: '' }).run('true'), /ECONNREFUSED/);
  await assert.rejects(shellTo({ host: '127.0.0.1', port: 1, username: 'pi', privateKey: '/nowhere', hostKey: '' }).run('true'), /private key \/nowhere/);
});
