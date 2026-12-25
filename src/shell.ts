/**
 * Runs a command on a Raspberry Pi: on this machine, or on another over SSH.
 * Everything the plugin reads goes through one of the two, so a Pi
 * needs nothing installed.
 */
import { execFile } from 'node:child_process';
import type { ExecFileException } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'ssh2';
import type { ConnectConfig } from 'ssh2';

export interface Shell {
  /** What *command*, for `sh`, writes; fails if it ends with an error, or takes longer than *timeoutMs*. */
  run(command: string, timeoutMs?: number): Promise<string>;
  close(): void;
}

export const TIMEOUT_MS = 10_000;
/** How long to leave a Pi alone that refused the login: asked every few seconds, it may lock the address out. */
export const REFUSED_MS = 5 * 60_000;

const noAnswer = (timeoutMs: number): Error => new Error(`no answer within ${timeoutMs / 1000} s`);

/** Why a command failed, in short: Node's own message has the whole script in it. */
function failure(error: ExecFileException, timeoutMs: number): Error {
  if (typeof error.code === 'number') {
    return new Error(`the command ended with ${error.code}`);
  }
  if (error.killed) {
    return noAnswer(timeoutMs);
  }
  // Without a signal it never ran, or wrote too much: that message is short.
  return error.signal ? new Error(`the command was ended by ${error.signal}`) : error;
}

export class LocalShell implements Shell {
  run(command: string, timeoutMs = TIMEOUT_MS): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile('sh', ['-c', command], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => (error ? reject(failure(error, timeoutMs)) : resolve(stdout)));
    });
  }

  close(): void {}
}

export interface SshTarget {
  host: string;
  port: number;
  username: string;
  password?: string;
  /** Path of a private key on the Homebridge machine. */
  privateKey: string;
  /** The host key's fingerprint the user expects, "SHA256:…"; wins over the remembered one. */
  hostKey: string;
}

/** Remembers a Pi's host key from the first connection on. */
export interface KnownHost {
  get(): string | undefined;
  set(fingerprint: string): void;
}

/** As `ssh-keygen -l` shows it. */
export const fingerprint = (key: Buffer): string => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;

const quote = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

export class SshShell implements Shell {
  readonly #target: SshTarget;
  readonly #known: KnownHost;
  readonly #now: () => number;
  #connection: Promise<Client> | undefined;
  #refused: { error: Error; at: number } | undefined;

  constructor(target: SshTarget, known: KnownHost, now: () => number = Date.now) {
    this.#target = target;
    this.#known = known;
    this.#now = now;
  }

  async run(command: string, timeoutMs = TIMEOUT_MS): Promise<string> {
    const connection = this.#connect();
    const client = await connection;
    return new Promise((resolve, reject) => {
      let output = '';
      const lost = (): void => done(new Error('the connection was lost'));
      // A Pi that hangs keeps the connection open: give it up, the next command makes a new one.
      const timer = setTimeout(() => {
        this.#forget(connection);
        client.destroy();
        done(noAnswer(timeoutMs));
      }, timeoutMs);
      const done = (error?: Error): void => {
        clearTimeout(timer);
        client.off('close', lost);
        if (error) {
          reject(error);
        } else {
          resolve(output);
        }
      };
      client.once('close', lost);
      client.exec(`sh -c ${quote(command)}`, (error, stream) => {
        if (error) {
          done(error);
          return;
        }
        stream.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
        stream.stderr.resume();
        stream.on('error', () => undefined);
        stream.on('close', (code: number | null | undefined) => {
          if (code === 0) {
            done();
          } else if (typeof code === 'number') {
            done(new Error(`the command ended with ${code}`));
          } else {
            lost();
          }
        });
        stream.end();
      });
    });
  }

  close(): void {
    void this.#connection?.then((client) => client.end(), () => undefined);
    this.#connection = undefined;
  }

  #connect(): Promise<Client> {
    if (this.#refused && this.#now() - this.#refused.at < REFUSED_MS) {
      return Promise.reject(this.#refused.error);
    }
    this.#refused = undefined;
    if (!this.#connection) {
      const connection: Promise<Client> = this.#open(() => this.#forget(connection)).catch((error: Error) => {
        this.#forget(connection);
        throw error;
      });
      this.#connection = connection;
    }
    return this.#connection;
  }

  /** The next command makes a new connection, unless there is one already: an old one may end late. */
  #forget(connection: Promise<Client>): void {
    if (this.#connection === connection) {
      this.#connection = undefined;
    }
  }

  /** Logs in; *ended* is called when that connection is over. */
  async #open(ended: () => void): Promise<Client> {
    const { host, port, username, password, privateKey } = this.#target;
    const options: ConnectConfig = { host, port, username, readyTimeout: TIMEOUT_MS, keepaliveInterval: 15_000 };
    if (privateKey) {
      options.privateKey = await readFile(privateKey).catch(() => {
        throw new Error(`the private key ${privateKey} cannot be read`);
      });
    }
    if (password) {
      options.password = password;
    }
    return new Promise((resolve, reject) => {
      const client = new Client();
      let wrongKey: Error | undefined;
      let seen = '';
      options.hostVerifier = (key: Buffer): boolean => {
        seen = fingerprint(key);
        const expected = this.#target.hostKey || this.#known.get();
        if (expected && expected !== seen) {
          wrongKey = new Error(`its host key is not the one known: now ${seen}. If you set it up anew, enter this as Host key under Advanced in the settings`);
          return false;
        }
        return true;
      };
      client.once('ready', () => {
        this.#known.set(seen);
        resolve(client);
      });
      client.on('error', (error: Error & { level?: string }) => {
        const refused = wrongKey ?? (error.level === 'client-authentication' ? new Error('it refused the login: check the username and password or key') : undefined);
        if (refused) {
          this.#refused = { error: refused, at: this.#now() };
        }
        reject(refused ?? error);
      });
      client.once('close', () => {
        ended();
        reject(new Error('the connection was closed'));
      });
      try {
        client.connect(options);
      } catch (error) {
        // Such as a key that is none, or one with a passphrase.
        reject(error as Error);
      }
    });
  }
}
