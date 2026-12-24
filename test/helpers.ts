/**
 * What the tests share: a folder with the files of a Raspberry Pi 5, its
 * serial number made up, a log that keeps its lines, and readings.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { Logging } from 'homebridge';

import { readPi } from '../src/config.ts';
import type { PiConfig } from '../src/config.ts';
import type { PiSource } from '../src/monitor.ts';
import type { Readings } from '../src/readings.ts';

export const FILES: Record<string, string> = {
  '/proc/device-tree/model': 'Raspberry Pi 5 Model B Rev 1.0\0',
  '/proc/device-tree/serial-number': '00000000deadbeef\0',
  '/etc/os-release': 'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\n',
  '/proc/uptime': '7345.12 27000.55\n',
  '/sys/class/thermal/thermal_zone0/temp': '59850\n',
  '/proc/stat': 'cpu  17762 0 3836 208667 27511 0 140 0 0 0\ncpu0 4002 0 925 52254 7095 0 122 0 0 0\n',
  '/proc/meminfo': 'MemTotal:        8256448 kB\nMemFree:         2813248 kB\nMemAvailable:    5690000 kB\nSwapTotal:        204784 kB\nSwapFree:         107504 kB\n',
  '/proc/mounts': 'sysfs /sys sysfs ro,nosuid 0 0\n/dev/sda2 / ext4 rw,noatime 0 0\n',
  '/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq': '1500000\n',
  '/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq': '2400000\n',
  '/sys/class/net/eth0/device/uevent': '',
  '/sys/class/net/eth0/statistics/rx_bytes': '1000000\n',
  '/sys/class/net/eth0/statistics/tx_bytes': '500000\n',
  '/sys/class/net/docker0/statistics/rx_bytes': '777\n',
  '/sys/class/net/docker0/statistics/tx_bytes': '777\n',
  '/sys/class/hwmon/hwmon0/name': 'cpu_thermal\n',
  '/sys/class/hwmon/hwmon1/name': 'pwmfan\n',
  '/sys/class/hwmon/hwmon1/fan1_input': '3814\n',
  '/sys/class/hwmon/hwmon1/pwm1': '125\n',
  '/sys/class/hwmon/hwmon3/name': 'rpi_volt\n',
  '/sys/class/hwmon/hwmon3/in0_lcrit_alarm': '0\n',
};

/** Writes *files* into a new folder, or into *root*, and says where. */
export function piFiles(files: Record<string, string> = FILES, root = mkdtempSync(join(tmpdir(), 'raspberry-monitor-'))): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(root + path), { recursive: true });
    writeFileSync(root + path, text);
  }
  return root;
}

export const config = (raw: Record<string, unknown> = {}): PiConfig => readPi(raw).pi;

/** A Pi that reads what *read* says. */
export const fakePi = (read: () => Readings | Promise<Readings>, more: Partial<PiSource> = {}): PiSource => ({
  read: async () => read(),
  updates: async () => undefined,
  close: () => undefined,
  ...more,
});

/** What a healthy Pi reads. */
export function readings(overrides: Partial<Readings> = {}): Readings {
  return {
    model: 'Raspberry Pi 5 Model B Rev 1.0',
    serial: '00000000deadbeef',
    system: 'Debian GNU/Linux 12 (bookworm)',
    uptimeSeconds: 7345,
    temperature: 59.9,
    fan: { rpm: 3814, drive: 49 },
    cpu: 7,
    memory: 31,
    memoryBytes: 8_454_602_752,
    storage: { usedBytes: 36e9, totalBytes: 62e9, usedPercent: 61 },
    throttling: { underVoltage: false, slowed: false },
    at: 0,
    ...overrides,
  };
}

export interface TestLog extends Logging {
  lines: string[];
}

/** A log that keeps its lines as "level: message". */
export function testLog(): TestLog {
  const lines: string[] = [];
  const at = (level: string) => (message: string) => void lines.push(`${level}: ${message}`);
  return Object.assign(at('info'), {
    lines,
    prefix: 'test',
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    debug: () => undefined,
    success: at('info'),
    log: (level: string, message: string) => void lines.push(`${level}: ${message}`),
  }) as unknown as TestLog;
}
