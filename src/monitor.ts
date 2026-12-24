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

const REASONS: Reason[] = ['fan', 'heat', 'power', 'storage', 'readOnly', 'services', 'offline'];

/** How often to look for updates. */
export const UPDATES_EVERY_MS = 60 * 60_000;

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
  /** How many updates are waiting, if known. */
  updates?: number;
}

export type PiSource = Pick<Pi, 'read' | 'updates' | 'close'>;

export class PiMonitor extends EventEmitter<{ update: [] }> {
  readonly config: PiConfig;
  readings: Readings | undefined;
  /** Why the last reading failed, if it did. */
  error: string | undefined;

  /** How many updates are waiting; undefined until known. */
  updates: number | undefined;

  readonly #log: Logging;
  readonly #pi: PiSource;
  readonly #alarm: AlarmTracker;
  readonly #now: () => number;
  #lookedAt: number | undefined;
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

  /** Asks how many updates are waiting; keeps what was known if that fails. */
  async lookForUpdates(): Promise<void> {
    if (!this.config.sensors.updates) {
      return;
    }
    this.#lookedAt = this.#now();
    try {
      this.updates = await this.#pi.updates();
      this.emit('update');
    } catch {
      // The readings say why it does not answer.
    }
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
      updates: this.updates,
    };
  }

  #reasons(): Reason[] {
    return REASONS.filter((reason) => this.#alarm.has(reason));
  }

  async #round(): Promise<void> {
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
      this.#noteAlarm(() => this.#alarm.update(readings));
    } catch (error) {
      const message = (error as Error).message;
      // Only a new reason is worth a line.
      if (message !== this.error) {
        this.#log.warn(`${this.config.name}: could not be read: ${message}`);
      }
      this.error = message;
      this.#noteAlarm(() => this.#alarm.silent(this.#now()));
    }
    this.emit('update');
    if (this.online && (this.#lookedAt === undefined || this.#now() - this.#lookedAt >= UPDATES_EVERY_MS)) {
      void this.lookForUpdates();
    }
  }

  /** Does *change* to the alarm and logs if it went off for a new reason, or is over. */
  #noteAlarm(change: () => void): void {
    const before = this.#reasons();
    change();
    const now = this.#reasons();
    if (now.some((reason) => !before.includes(reason))) {
      this.#log.warn(`${this.config.name}: alarm: ${this.problems.join('; ')}`);
    } else if (before.length && !now.length) {
      this.#log.info(`${this.config.name}: alarm over`);
    }
  }

  #introduce(r: Readings): void {
    if (r.temperature === undefined) {
      this.#log.warn(`${this.config.name}: no CPU temperature there: is it a Raspberry Pi running Linux?`);
    } else {
      this.#log.info(`${this.config.name}: ${r.model ?? 'Raspberry Pi'}, ${r.temperature} °C, ${r.fan ? `fan at ${r.fan.rpm} rpm` : 'no fan found'}`);
    }
  }
}
