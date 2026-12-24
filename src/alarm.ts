/**
 * When the alarm goes off, and when it is over. Each reason has to last a
 * while before it counts, so a short peak at the start sets nothing off, and
 * has to be clearly over before it ends, so an alarm at the limit does not
 * come and go, with a message to the phone each time.
 */
import type { PiConfig } from './config.ts';
import type { Readings } from './readings.ts';

export type Reason = 'fan' | 'heat' | 'power' | 'storage' | 'readOnly' | 'services' | 'offline';

/** How long a stopped fan, the heat or a failed service has to last before it is an alarm. */
export const HOLD_MS = 30_000;
/** How long another Pi may be silent: longer than a restart takes. */
export const OFFLINE_MS = 3 * 60_000;
/** How long the voltage has to be fine again before that alarm ends. */
export const VOLTAGE_CLEAR_MS = 5 * 60_000;
/** How far below its limit the temperature, in °C, and the storage, in %, end their alarm. */
export const COOLED_BY = 5;
export const FREED_BY = 2;

export class AlarmTracker {
  readonly #config: PiConfig;
  /** Since when a reason has been seen without a break. */
  readonly #since = new Map<Reason, number>();
  readonly #active = new Map<Reason, string>();
  #lastLowVoltage = 0;

  constructor(config: PiConfig) {
    this.#config = config;
  }

  /** What is wrong, in words; empty while all is well. */
  get problems(): string[] {
    return [...this.#active.values()];
  }

  has(reason: Reason): boolean {
    return this.#active.has(reason);
  }

  update(readings: Readings): void {
    const { at, fan, temperature, throttling, storage, readOnly, failedServices } = readings;
    const { alarms, maxTemperature, maxStorage } = this.#config;
    this.#judge('offline', false, false, 0, at, '');

    if (alarms.fan) {
      const stopped = fan !== undefined && fan.drive > 0 && fan.rpm === 0;
      this.#judge('fan', stopped, stopped, HOLD_MS, at, 'The fan does not turn');
    }
    if (alarms.heat) {
      const hot = temperature !== undefined && temperature >= maxTemperature;
      // Low voltage slows the CPU down as well; that is the power alarm's.
      const slowed = Boolean(throttling?.slowed && !throttling.underVoltage);
      const warm = temperature !== undefined && temperature > maxTemperature - COOLED_BY;
      const degrees = temperature === undefined ? '' : `: ${Math.round(temperature)} °C`;
      this.#judge('heat', hot || slowed, slowed || warm, HOLD_MS, at, `Too hot${degrees}${slowed ? ', the CPU is slowed down' : ''}`);
    }
    if (alarms.power) {
      const low = throttling?.underVoltage === true;
      if (low) {
        this.#lastLowVoltage = at;
      }
      this.#judge('power', low, at - this.#lastLowVoltage < VOLTAGE_CLEAR_MS, 0, at, 'The power supply is too weak: low voltage');
    }
    if (alarms.storage) {
      const used = storage?.usedPercent;
      this.#judge('storage', used !== undefined && used >= maxStorage, used !== undefined && used > maxStorage - FREED_BY, 0, at, `The storage is ${used} % full`);
    }
    if (alarms.readOnly) {
      this.#judge('readOnly', readOnly === true, false, 0, at, 'The storage can only be read: it may be failing');
    }
    if (alarms.services) {
      const failed = failedServices ?? [];
      this.#judge('services', failed.length > 0, false, HOLD_MS, at, `Failed: ${failed.join(', ')}`);
    }
  }

  /** It could not be read. What was wrong before stays so; what was about to be is forgotten. */
  silent(at: number): void {
    for (const reason of [...this.#since.keys()]) {
      if (reason !== 'offline' && !this.#active.has(reason)) {
        this.#since.delete(reason);
      }
    }
    if (this.#config.alarms.offline) {
      this.#judge('offline', true, true, OFFLINE_MS, at, 'It does not answer');
    }
  }

  /** Starts *reason* once *on* has held for *holdMs*, and keeps it while *stays*. */
  #judge(reason: Reason, on: boolean, stays: boolean, holdMs: number, at: number, words: string): void {
    if (this.#active.has(reason)) {
      if (on || stays) {
        this.#active.set(reason, words);
      } else {
        this.#active.delete(reason);
        this.#since.delete(reason);
      }
      return;
    }
    if (!on) {
      this.#since.delete(reason);
      return;
    }
    const since = this.#since.get(reason) ?? at;
    this.#since.set(reason, since);
    if (at - since >= holdMs) {
      this.#active.set(reason, words);
    }
  }
}
