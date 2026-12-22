/**
 * The Pi, read every so often. HomeKit and the dashboard both show what
 * this knows.
 */
import { EventEmitter } from 'node:events';

import type { Logging } from 'homebridge';

import { AlarmTracker } from './alarm.ts';
import type { Reason } from './alarm.ts';
import type { PluginConfig } from './config.ts';
import { Pi } from './pi.ts';
import type { Readings } from './readings.ts';
import { restartPi } from './restart.ts';

const REASONS: Reason[] = ['fan', 'heat', 'power', 'storage'];

/** What the dashboard is sent; the serial number stays here. */
export interface PiSnapshot {
  name: string;
  readings?: Omit<Readings, 'serial'>;
  problems: string[];
  /** Which reasons the alarm has, for the tiles to mark. */
  reasons: Reason[];
  restarting: boolean;
}

export class PiMonitor extends EventEmitter<{ update: [] }> {
  readonly config: PluginConfig;
  readings: Readings | undefined;
  /** Whether the Pi was told to restart, which ends this too. */
  restarting = false;

  readonly #log: Logging;
  readonly #pi: Pick<Pi, 'read'>;
  readonly #alarm: AlarmTracker;
  readonly #restart: () => Promise<void>;
  #timer: NodeJS.Timeout | undefined;
  #polling: Promise<void> | undefined;

  constructor(config: PluginConfig, log: Logging, pi: Pick<Pi, 'read'> = new Pi(), restart: () => Promise<void> = restartPi) {
    super();
    this.config = config;
    this.#log = log;
    this.#pi = pi;
    this.#restart = restart;
    this.#alarm = new AlarmTracker(config);
  }

  /** What is wrong, in words; empty while all is well. */
  get problems(): string[] {
    return this.#alarm.problems;
  }

  /** Polls now and then every *intervalMs*. */
  start(intervalMs: number): void {
    void this.poll().then(() => {
      const r = this.readings;
      if (r?.temperature === undefined) {
        this.#log.warn('No CPU temperature here: is this a Raspberry Pi running Linux?');
      } else {
        this.#log.info(`${r.model ?? 'Raspberry Pi'}: ${r.temperature} °C, ${r.fan ? `fan at ${r.fan.rpm} rpm` : 'no fan found'}`);
      }
    });
    this.#timer = setInterval(() => void this.poll(), intervalMs);
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  /** One reading. They never overlap. */
  poll(): Promise<void> {
    this.#polling ??= this.#round().finally(() => {
      this.#polling = undefined;
    });
    return this.#polling;
  }

  /** Restarts the Pi; fails with why if it may not. */
  async restart(): Promise<void> {
    try {
      await this.#restart();
    } catch (error) {
      this.#log.error((error as Error).message);
      throw error;
    }
    this.restarting = true;
    this.#log.info('Restarting the Pi');
  }

  snapshot(): PiSnapshot {
    const { serial: _serial, ...readings } = this.readings ?? ({} as Readings);
    return {
      name: this.config.name,
      readings: this.readings && readings,
      problems: this.problems,
      reasons: REASONS.filter((reason) => this.#alarm.has(reason)),
      restarting: this.restarting,
    };
  }

  async #round(): Promise<void> {
    const before = new Set(REASONS.filter((reason) => this.#alarm.has(reason)));
    const wasWrong = before.size > 0;
    this.readings = await this.#pi.read();
    this.#alarm.update(this.readings);
    const now = REASONS.filter((reason) => this.#alarm.has(reason));
    if (now.some((reason) => !before.has(reason))) {
      this.#log.warn(`Alarm: ${this.problems.join('; ')}`);
    } else if (wasWrong && !now.length) {
      this.#log.info('Alarm over');
    }
    this.emit('update');
  }
}
