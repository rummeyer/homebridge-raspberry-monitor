/**
 * An SSH server in the test's own process, which runs what it is told with
 * this machine's `sh`, and the shells that log in to it.
 */
import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';

import ssh2 from 'ssh2';

import { fingerprint, SshShell } from '../src/shell.ts';
import type { KnownHost, SshTarget } from '../src/shell.ts';

/** The one the server takes. */
export const password = 'hunter2';

export interface Server {
  target: SshTarget;
  /** The fingerprint of its host key. */
  key: string;
  /** A private key it takes as well. */
  clientKey: string;
  /** How often a password was tried. */
  logins: number;
  /** Ends the connection instead of answering a command, as a Pi going down does. */
  drop: boolean;
  /** Does not take a command at all. */
  refuse: boolean;
}

const closing: (() => void)[] = [];

/** Ends every server and shell made here. */
export const closeAll = (): void => closing.splice(0).forEach((close) => close());

export async function sshServer(): Promise<Server> {
  const pair = ssh2.utils.generateKeyPairSync('ed25519');
  const client = ssh2.utils.generateKeyPairSync('ed25519');
  const publicKey = (key: string): Buffer => (ssh2.utils.parseKey(key) as { getPublicSSH(): Buffer }).getPublicSSH();
  const state: Server = {
    target: { host: '127.0.0.1', port: 0, username: 'pi', password, privateKey: '', hostKey: '' },
    key: fingerprint(publicKey(pair.public)), clientKey: client.private, logins: 0, drop: false, refuse: false,
  };
  const server = new ssh2.Server({ hostKeys: [pair.private] }, (connection) => {
    connection.on('error', () => undefined);
    connection.on('authentication', (context) => {
      if (context.method === 'password') {
        state.logins += 1;
        if (context.username === 'pi' && context.password === password) {
          context.accept();
          return;
        }
      }
      if (context.method === 'publickey' && context.key.data.equals(publicKey(client.public))) {
        context.accept();
        return;
      }
      context.reject(['password', 'publickey']);
    });
    connection.on('session', (accept) => {
      accept().on('exec', (acceptExec, reject, info) => {
        if (state.refuse) {
          reject();
          return;
        }
        const stream = acceptExec();
        stream.on('error', () => undefined);
        if (state.drop) {
          connection.end();
          return;
        }
        const child = execFile('sh', ['-c', info.command], (error, stdout) => {
          if (stream.writable) {
            stream.write(stdout);
            stream.exit(error ? 1 : 0);
            stream.end();
          }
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

export function known(hostKey?: string): KnownHost & { hostKey?: string } {
  const host = { hostKey, get: () => host.hostKey, set: (key: string) => void (host.hostKey = key) };
  return host;
}

export function shellTo(target: SshTarget, host = known(), now?: () => number): SshShell {
  const shell = new SshShell(target, host, now);
  closing.push(() => shell.close());
  return shell;
}
