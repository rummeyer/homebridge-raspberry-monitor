/**
 * Reads the Raspberry Pi this runs on: files Linux keeps under /proc and
 * /sys, and `vcgencmd`, which comes with Raspberry Pi OS. Nothing to
 * install, and no root. What is not there — no fan, no `vcgencmd`, as in a
 * container — is left undefined.
 */
import { execFile } from 'node:child_process';
import { readdir, readFile, statfs } from 'node:fs/promises';

import { cpuLoad, readCpuTimes, readFan, readMemory, readNumber, readStorage, readString, readSystem, readTemperature, readThrottled, readUptime } from './readings.ts';
import type { CpuTimes, Readings, Throttling } from './readings.ts';

export interface PiDeps {
  /** Where /proc, /sys and /etc are; a folder of recorded files in the tests. */
  root?: string;
  vcgencmd?: () => Promise<string | undefined>;
  statfs?: () => Promise<{ bsize: number; blocks: number; bfree: number; bavail: number }>;
  now?: () => number;
}

function askFirmware(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('vcgencmd', ['get_throttled'], { timeout: 3000 }, (error, stdout) => resolve(error ? undefined : stdout));
  });
}

export class Pi {
  readonly #root: string;
  readonly #vcgencmd: () => Promise<string | undefined>;
  readonly #statfs: NonNullable<PiDeps['statfs']>;
  readonly #now: () => number;
  #cpu: CpuTimes | undefined;

  constructor(deps: PiDeps = {}) {
    this.#root = deps.root ?? '';
    this.#vcgencmd = deps.vcgencmd ?? askFirmware;
    this.#statfs = deps.statfs ?? (() => statfs('/'));
    this.#now = deps.now ?? Date.now;
  }

  async read(): Promise<Readings> {
    const [model, serial, system, uptime, temperature, stat, memory, sensors, storage, throttled] = await Promise.all([
      this.#file('/proc/device-tree/model'),
      this.#file('/proc/device-tree/serial-number'),
      this.#file('/etc/os-release'),
      this.#file('/proc/uptime'),
      this.#file('/sys/class/thermal/thermal_zone0/temp'),
      this.#file('/proc/stat'),
      this.#file('/proc/meminfo'),
      this.#sensors(),
      this.#statfs().catch(() => undefined),
      this.#vcgencmd(),
    ]);
    const times = readCpuTimes(stat);
    const cpu = cpuLoad(this.#cpu, times);
    this.#cpu = times;
    return {
      model: readString(model),
      serial: readString(serial),
      system: readSystem(system),
      uptimeSeconds: readUptime(uptime),
      temperature: readTemperature(temperature),
      fan: sensors.fan,
      cpu,
      ...readMemory(memory),
      storage: storage && readStorage(storage),
      throttling: this.#throttling(readThrottled(throttled), sensors.lowVoltage),
      at: this.#now(),
    };
  }

  /** The kernel remembers a dip between two readings; the firmware says only what is so now. */
  #throttling(firmware: Throttling | undefined, lowVoltage: boolean | undefined): Throttling | undefined {
    if (!firmware && lowVoltage === undefined) {
      return undefined;
    }
    return { underVoltage: Boolean(firmware?.underVoltage || lowVoltage), slowed: firmware?.slowed ?? false };
  }

  /** The fan and the voltage alarm, whose hwmon numbers change from one start to the next. */
  async #sensors(): Promise<{ fan?: Readings['fan']; lowVoltage?: boolean }> {
    const folder = '/sys/class/hwmon';
    const found: { fan?: Readings['fan']; lowVoltage?: boolean } = {};
    const entries = await readdir(this.#root + folder).catch(() => [] as string[]);
    for (const entry of entries) {
      const at = `${folder}/${entry}`;
      const name = readString(await this.#file(`${at}/name`));
      if (name === 'pwmfan') {
        found.fan = readFan(await this.#file(`${at}/fan1_input`), await this.#file(`${at}/pwm1`));
      } else if (name === 'rpi_volt') {
        const alarm = readNumber(await this.#file(`${at}/in0_lcrit_alarm`));
        found.lowVoltage = alarm === undefined ? undefined : alarm !== 0;
      }
    }
    return found;
  }

  #file(path: string): Promise<string | undefined> {
    return readFile(this.#root + path, 'utf8').catch(() => undefined);
  }
}
