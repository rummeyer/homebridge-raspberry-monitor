/**
 * One Raspberry Pi, read every so often. HomeKit and the dashboard both show
 * what this knows.
 */
import { EventEmitter } from 'node:events';

import type { Logging } from 'homebridge';

import { AlarmTracker } from './alarm.ts';
import type { Reason } from './alarm.ts';
import type { PiConfig } from './config.ts';
import type { Pi } from './pi.ts';
import type { Readings } from './readings.ts';

const REASONS: Reason[] = ['fan', 'heat', 'power', 'storage', 'offline'];

/** How long a restart may take before it no longer counts as one. */
export const RESTART_MS = 5 * 60_000;

/** What the dashboard is sent about one Pi; the login and the serial number stay here. */
export interface PiSnapshot {
  name: string;
  /** Whether the last reading worked; otherwise the readings are the last known. */
  online: boolean;
  /** Why the last reading failed, if it did. */
  error?: string;
  readings?: Omit<Readings, 'serial'>;
  problems: string[];
  /** Which reasons the alarm has, for the tiles to mark. */
  reasons: Reason[];
  restarting: boolean;
}

export type PiSource = Pick<Pi, 'read' | 'restart' | 'close'>;

export class PiMonitor extends EventEmitter<{ update: [] }> {
  readonly config: PiConfig;
  readings: Readings | undefined;
  /** Why the last reading failed, if it did. */
  error: string | undefined;

  readonly #log: Logging;
  readonly #pi: PiSource;
  readonly #alarm: AlarmTracker;
  readonly #now: () => number;
  #restartedAt: number | undefined;
  #timer: NodeJS.Timeout | undefined;
  #polling: Promise<void> | undefined;

  constructor(config: PiConfig, log: Logging, pi: PiSource, now: () => number = Date.now) {
    super();
    this.config = config;
    this.#log = log;
    this.#pi = pi;
    this.#now = now;
    this.#alarm = new AlarmTracker(config);
  }

  /** What is wrong, in words; empty while all is well. */
  get problems(): string[] {
    return this.#alarm.problems;
  }

  get online(): boolean {
    return this.readings !== undefined && this.error === undefined;
  }

  get restarting(): boolean {
    return this.#restartedAt !== undefined;
  }

  /** Polls now and then every *intervalMs*. */
  start(intervalMs: number): void {
    void this.poll();
    this.#timer = setInterval(() => void this.poll(), intervalMs);
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#pi.close();
  }

  /** One reading. They never overlap. */
  poll(): Promise<void> {
    this.#polling ??= this.#round().finally(() => {
      this.#polling = undefined;
    });
    return this.#polling;
  }

  /** Restarts the Pi; fails with why if it cannot. */
  async restart(): Promise<void> {
    try {
      await this.#pi.restart();
    } catch (error) {
      this.#log.error(`${this.config.name}: ${(error as Error).message}`);
      throw error;
    }
    this.#restartedAt = this.#now();
    this.#log.info(`${this.config.name}: restarting`);
    this.emit('update');
  }

  snapshot(): PiSnapshot {
    const { serial: _serial, ...readings } = this.readings ?? ({} as Readings);
    return {
      name: this.config.name,
      online: this.online,
      error: this.error,
      readings: this.readings && readings,
      problems: this.problems,
      reasons: this.#reasons(),
      restarting: this.restarting,
    };
  }

  #reasons(): Reason[] {
    return REASONS.filter((reason) => this.#alarm.has(reason));
  }

  async #round(): Promise<void> {
    const before = this.#reasons();
    try {
      const readings = await this.#pi.read();
      const first = this.readings === undefined;
      this.readings = readings;
      if (first) {
        this.#introduce(readings);
      } else if (this.error !== undefined) {
        this.#log.info(`${this.config.name}: answers again`);
      }
      this.error = undefined;
      this.#alarm.update(readings);
    } catch (error) {
      const message = (error as Error).message;
      // Only a new reason is worth a line, and none while it restarts.
      if (message !== this.error && !this.restarting) {
        this.#log.warn(`${this.config.name}: could not be read: ${message}`);
      }
      this.error = message;
      this.#alarm.silent(this.#now());
    }
    this.#endRestart();
    const now = this.#reasons();
    if (now.some((reason) => !before.includes(reason))) {
      this.#log.warn(`${this.config.name}: alarm: ${this.problems.join('; ')}`);
    } else if (before.length && !now.length) {
      this.#log.info(`${this.config.name}: alarm over`);
    }
    this.emit('update');
  }

  #introduce(r: Readings): void {
    if (r.temperature === undefined) {
      this.#log.warn(`${this.config.name}: no CPU temperature there: is it a Raspberry Pi running Linux?`);
    } else {
      this.#log.info(`${this.config.name}: ${r.model ?? 'Raspberry Pi'}, ${r.temperature} °C, ${r.fan ? `fan at ${r.fan.rpm} rpm` : 'no fan found'}`);
    }
  }

  /** The restart is over once the Pi says it has been up for less long than since it was told to. */
  #endRestart(): void {
    if (this.#restartedAt === undefined) {
      return;
    }
    const since = this.#now() - this.#restartedAt;
    const uptime = this.readings?.uptimeSeconds;
    if (since > RESTART_MS || (this.online && uptime !== undefined && uptime * 1000 < since)) {
      this.#restartedAt = undefined;
    }
  }
}
