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
}

/** The whole platform as the plugin uses it. */
export interface PluginConfig {
  name: string;
  sensors: Sensors;
  alarms: Alarms;
  /** °C from which it is too hot. */
  maxTemperature: number;
  /** % from which the storage is nearly full. */
  maxStorage: number;
  pollSeconds: number;
  dashboard: boolean;
  dashboardPort: number;
  /** Whether the dashboard has the Restart button. */
  dashboardRestart: boolean;
}

export const DEFAULTS = {
  name: 'Raspberry Pi',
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
};

export const DEFAULT_ALARMS: Alarms = {
  fan: true,
  heat: true,
  power: true,
  storage: true,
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

/** The platform's settings. */
export function readConfig(raw: PlatformConfig | Record<string, unknown>): PluginConfig {
  return {
    name: text(raw.name) || DEFAULTS.name,
    sensors: flags(raw.sensors, DEFAULT_SENSORS),
    alarms: flags(raw.alarms, DEFAULT_ALARMS),
    maxTemperature: wholeIn(raw.maxTemperature, 40, 110, DEFAULTS.maxTemperature),
    maxStorage: wholeIn(raw.maxStorage, 10, 100, DEFAULTS.maxStorage),
    pollSeconds: wholeIn(raw.pollSeconds, MIN_POLL_SECONDS, 3600, DEFAULTS.pollSeconds),
    dashboard: flag(raw.dashboard, false),
    dashboardPort: wholeIn(raw.dashboardPort, 1, 65535, DEFAULTS.dashboardPort),
    dashboardRestart: flag(raw.dashboardRestart, false),
  };
}
