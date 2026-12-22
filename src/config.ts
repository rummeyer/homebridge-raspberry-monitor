/**
 * The settings, as config.json has them, and what the plugin makes of them:
 * every value checked, every missing one given its default.
 */
import type { PlatformConfig } from 'homebridge';

/** Which services the accessory has. */
export interface Sensors {
  /** The CPU temperature. */
  temperature: boolean;
  /** A leak sensor that goes off when something is wrong. */
  alarm: boolean;
  /** The Pi's own fan, with its speed. */
  fan: boolean;
  /** A fan whose speed is the CPU load. */
  cpu: boolean;
  /** A fan whose speed is the memory in use. */
  memory: boolean;
  /** A humidity sensor, its humidity how full the SD card or SSD is. */
  storage: boolean;
  /** A switch that restarts the Pi and turns itself off again. */
  restart: boolean;
  /** An occupancy sensor, occupied while updates are waiting. */
  updates: boolean;
}

/** A script of the user's, a switch in HomeKit and a button on the dashboard. */
export interface Script {
  name: string;
  /** What to run, for `sh`; with `sudo`, one command with its arguments. */
  command: string;
  sudo: boolean;
}

/** What sets off the alarm. */
export interface Alarms {
  /** The fan is driven and does not turn. */
  fan: boolean;
  /** The CPU is at the limit, or slowed down by the heat. */
  heat: boolean;
  /** The power supply does not hold its voltage. */
  power: boolean;
  /** The SD card or SSD is nearly full. */
  storage: boolean;
  /** Another Pi does not answer. */
  offline: boolean;
  /** A script failed. */
  script: boolean;
}

/** One Raspberry Pi as the plugin uses it. */
export interface PiConfig {
  name: string;
  /** Empty for the machine Homebridge runs on; everything up to `hostKey` is for the others. */
  host: string;
  port: number;
  username: string;
  password?: string;
  /** Path of a private key on the Homebridge machine, instead of the password. */
  privateKey: string;
  /** The fingerprint of the host key to expect; empty for the one seen first. */
  hostKey: string;
  sensors: Sensors;
  alarms: Alarms;
  scripts: Script[];
  /** °C from which it is too hot. */
  maxTemperature: number;
  /** % from which the storage is nearly full. */
  maxStorage: number;
}

/** The whole platform as the plugin uses it. */
export interface PluginConfig {
  pis: PiConfig[];
  pollSeconds: number;
  dashboard: boolean;
  dashboardPort: number;
  /** Whether the dashboard has buttons, for Restart and the scripts. */
  dashboardRestart: boolean;
}

export const DEFAULTS = {
  name: 'Raspberry Pi',
  port: 22,
  maxTemperature: 80,
  maxStorage: 90,
  pollSeconds: 15,
  dashboardPort: 8585,
};

export const DEFAULT_SENSORS: Sensors = {
  temperature: true,
  alarm: true,
  fan: true,
  cpu: true,
  memory: true,
  storage: true,
  // Needs a right the Homebridge user does not have, see README.md.
  restart: false,
  updates: false,
};

export const DEFAULT_ALARMS: Alarms = {
  fan: true,
  heat: true,
  power: true,
  storage: true,
  offline: true,
  script: true,
};

/** Poll no faster than this. */
export const MIN_POLL_SECONDS = 5;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** A whole number between *min* and *max*, else *fallback*. */
export function wholeIn(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

/** *defaults*, with each switch *raw* has in its place. */
function flags<T extends object>(raw: unknown, defaults: T): T {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, flag(given[key], fallback as boolean)])) as T;
}

/** One Pi from config.json, or the reasons it cannot be used. */
export function readPi(raw: unknown): { pi: PiConfig; problems: string[] } {
  const entry = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const password = typeof entry.password === 'string' && entry.password ? entry.password : undefined;
  const pi: PiConfig = {
    name: text(entry.name) || DEFAULTS.name,
    host: text(entry.host),
    port: wholeIn(entry.port, 1, 65535, DEFAULTS.port),
    username: text(entry.username),
    password,
    privateKey: text(entry.privateKey),
    hostKey: text(entry.hostKey),
    sensors: flags(entry.sensors, DEFAULT_SENSORS),
    alarms: flags(entry.alarms, DEFAULT_ALARMS),
    scripts: [],
    maxTemperature: wholeIn(entry.maxTemperature, 40, 110, DEFAULTS.maxTemperature),
    maxStorage: wholeIn(entry.maxStorage, 10, 100, DEFAULTS.maxStorage),
  };
  for (const raw of Array.isArray(entry.scripts) ? entry.scripts : []) {
    const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const script = { name: text(given.name), command: text(given.command), sudo: flag(given.sudo, false) };
    // One switched off, not filled in yet, or a second under the same name is left out, not the Pi.
    if (flag(given.enabled, true) && script.name && script.command && !pi.scripts.some((other) => other.name === script.name)) {
      pi.scripts.push(script);
    }
  }
  const problems: string[] = [];
  if (pi.host && !pi.username) {
    problems.push(`${pi.name}: no username`);
  }
  if (pi.host && !pi.password && !pi.privateKey) {
    problems.push(`${pi.name}: no password and no private key`);
  }
  if (!pi.host && pi.username) {
    problems.push(`${pi.name}: a username but no host`);
  }
  return { pi, problems };
}

/** What tells one Pi from another: where it is, so it can be renamed. */
export const placeOf = (pi: PiConfig): string => (pi.host ? `${pi.host.toLowerCase()}:${pi.port}` : 'this');

/** The platform's settings, and why any Pi among them was left out. Without a list, it is the Pi Homebridge runs on. */
export function readConfig(raw: PlatformConfig | Record<string, unknown>): { config: PluginConfig; problems: string[] } {
  const problems: string[] = [];
  const pis: PiConfig[] = [];
  for (const entry of Array.isArray(raw.pis) ? raw.pis : [{}]) {
    const read = readPi(entry);
    if (read.problems.length) {
      problems.push(...read.problems);
    } else if (pis.some((other) => placeOf(other) === placeOf(read.pi))) {
      problems.push(`${read.pi.name}: ${read.pi.host || 'this machine'} is in the settings twice`);
    } else {
      pis.push(read.pi);
    }
  }
  return {
    problems,
    config: {
      pis,
      pollSeconds: wholeIn(raw.pollSeconds, MIN_POLL_SECONDS, 3600, DEFAULTS.pollSeconds),
      dashboard: flag(raw.dashboard, false),
      dashboardPort: wholeIn(raw.dashboardPort, 1, 65535, DEFAULTS.dashboardPort),
      dashboardRestart: flag(raw.dashboardRestart, false),
    },
  };
}
