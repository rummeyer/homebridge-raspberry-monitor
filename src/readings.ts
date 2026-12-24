/**
 * What Linux and the Pi's firmware say, turned into what HomeKit and the
 * dashboard show. Pure functions of the files' text, so they are tested on
 * what a Raspberry Pi 5 answered.
 */

export interface Fan {
  /** Turns per minute, from the fan itself. */
  rpm: number;
  /** How hard it is driven, 0–100. */
  drive: number;
}

export interface Storage {
  usedBytes: number;
  totalBytes: number;
  /** How full, 0–100, as df shows it. */
  usedPercent: number;
}

/** What the firmware is doing right now to protect the Pi. */
export interface Throttling {
  underVoltage: boolean;
  /** The CPU's clock is held down, by heat or low voltage. */
  slowed: boolean;
}

export interface Readings {
  model?: string;
  serial?: string;
  /** "Debian GNU/Linux 12 (bookworm)". */
  system?: string;
  uptimeSeconds?: number;
  /** °C */
  temperature?: number;
  /** Undefined where the Pi has no fan on its fan connector. */
  fan?: Fan;
  /** 0–100, since the reading before. */
  cpu?: number;
  /** 0–100 */
  memory?: number;
  memoryBytes?: number;
  storage?: Storage;
  throttling?: Throttling;
  /** The CPU's clock now and at most, in MHz. */
  clock?: { now: number; max: number };
  /** What is swapped out to the storage, in bytes. */
  swapBytes?: number;
  /** What the chips on the board draw, in watts, without what hangs on USB; only a Pi 5 says so. */
  watts?: number;
  /** Bits per second, since the reading before. */
  network?: { down: number; up: number };
  /** Whether the system can no longer write to its storage. */
  readOnly?: boolean;
  /** The services that failed, by name; undefined without systemd. */
  failedServices?: string[];
  /** When these were read, in ms. */
  at: number;
}

const percent = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));

/** A number from a file with nothing else in it. */
export function readNumber(text: string | undefined): number | undefined {
  const trimmed = text?.trim();
  const value = Number(trimmed);
  return trimmed && Number.isFinite(value) ? value : undefined;
}

/** The device tree's strings end in a NUL. */
export function readString(text: string | undefined): string | undefined {
  return text?.replace(/\0/g, '').trim() || undefined;
}

/** Millidegrees → °C with one decimal. */
export function readTemperature(text: string | undefined): number | undefined {
  const value = readNumber(text);
  return value === undefined ? undefined : Math.round(value / 100) / 10;
}

/** The fan, from its turns and its PWM value of 0–255; undefined without a fan. */
export function readFan(rpm: string | undefined, pwm: string | undefined): Fan | undefined {
  const turns = readNumber(rpm);
  const drive = readNumber(pwm);
  return turns === undefined || drive === undefined ? undefined : { rpm: turns, drive: percent((drive / 255) * 100) };
}

/** PRETTY_NAME of /etc/os-release. */
export function readSystem(text: string | undefined): string | undefined {
  return /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(text ?? '')?.[1];
}

export function readUptime(text: string | undefined): number | undefined {
  return readNumber(text?.trim().split(' ')[0]);
}

export interface CpuTimes {
  busy: number;
  total: number;
}

/** The first line of /proc/stat: what all cores did since the start. Guest time is in user time already. */
export function readCpuTimes(text: string | undefined): CpuTimes | undefined {
  const match = /^cpu\s+(.+)$/m.exec(text ?? '');
  const times = match?.[1]!.trim().split(/\s+/).slice(0, 8).map(Number);
  if (!times || times.length < 5 || times.some(Number.isNaN)) {
    return undefined;
  }
  const total = times.reduce((sum, time) => sum + time, 0);
  // idle, and iowait, in which the CPU is idle too
  return { total, busy: total - times[3]! - times[4]! };
}

/** The load between two readings of the CPU's times. */
export function cpuLoad(before: CpuTimes | undefined, now: CpuTimes | undefined): number | undefined {
  if (!before || !now || now.total <= before.total) {
    return undefined;
  }
  return percent(((now.busy - before.busy) / (now.total - before.total)) * 100);
}

/** /proc/meminfo: what is in use is what is not available; the cache is. */
export function readMemory(text: string | undefined): Pick<Readings, 'memory' | 'memoryBytes' | 'swapBytes'> {
  const kilobytes = (name: string): number | undefined => {
    const match = new RegExp(`^${name}:\\s+(\\d+) kB$`, 'm').exec(text ?? '');
    return match ? Number(match[1]) : undefined;
  };
  const total = kilobytes('MemTotal');
  const available = kilobytes('MemAvailable');
  if (!total || available === undefined) {
    return {};
  }
  const swap = kilobytes('SwapTotal');
  return {
    memory: percent(((total - available) / total) * 100),
    memoryBytes: total * 1024,
    swapBytes: swap ? (swap - (kilobytes('SwapFree') ?? swap)) * 1024 : undefined,
  };
}

/** From statfs; as df does, of what users can fill, without the part kept for root. */
export function readStorage(stats: { bsize: number; blocks: number; bfree: number; bavail: number }): Storage | undefined {
  const used = stats.blocks - stats.bfree;
  const usable = used + stats.bavail;
  if (usable <= 0) {
    return undefined;
  }
  return { usedBytes: used * stats.bsize, totalBytes: stats.blocks * stats.bsize, usedPercent: percent((used / usable) * 100) };
}

/** `vcgencmd get_throttled`: the low bits are what is so now, the high ones what was since the start. */
export function readThrottled(text: string | undefined): Throttling | undefined {
  const match = /^throttled=0x([0-9a-f]+)\s*$/i.exec(text ?? '');
  if (!match) {
    return undefined;
  }
  const bits = parseInt(match[1]!, 16);
  return { underVoltage: (bits & 0b0001) !== 0, slowed: (bits & 0b0110) !== 0 };
}

/** Two files with kHz. */
export function readClock(now: string | undefined, max: string | undefined): Readings['clock'] {
  const [current, most] = [readNumber(now), readNumber(max)];
  return current && most ? { now: Math.round(current / 1000), max: Math.round(most / 1000) } : undefined;
}

/** `vcgencmd pmic_read_adc` of a Pi 5: a current and a voltage per rail, as "VDD_CORE_A current(7)=1.92A". Their products, added up. */
export function readWatts(text: string | undefined): number | undefined {
  const rails = new Map<string, { A?: number; V?: number }>();
  for (const [, rail, unit, value] of (text ?? '').matchAll(/^\s*(\w+)_([AV]) \w+\(\d+\)=([\d.]+)[AV]\s*$/gm)) {
    rails.set(rail!, { ...rails.get(rail!), [unit!]: Number(value) });
  }
  const watts = [...rails.values()].reduce((sum, { A = 0, V = 0 }) => sum + A * V, 0);
  return watts > 0 ? Math.round(watts * 10) / 10 : undefined;
}

export interface Traffic {
  received: number;
  sent: number;
  /** When, by the Pi's own time since its start, in seconds. */
  uptime: number;
}

/** A line per network card with the bytes received and sent since the start; undefined without one. */
export function readTraffic(text: string | undefined, uptime: number | undefined): Traffic | undefined {
  const cards = [...(text ?? '').matchAll(/^(\d+) (\d+)$/gm)];
  if (!cards.length || uptime === undefined) {
    return undefined;
  }
  const sum = (index: number): number => cards.reduce((total, card) => total + Number(card[index]), 0);
  return { received: sum(1), sent: sum(2), uptime };
}

/** The bits per second between two readings; none across a restart. */
export function networkSpeed(before: Traffic | undefined, now: Traffic | undefined): Readings['network'] {
  if (!before || !now || now.uptime <= before.uptime || now.received < before.received || now.sent < before.sent) {
    return undefined;
  }
  const rate = (bytes: number): number => Math.round((bytes * 8) / (now.uptime - before.uptime));
  return { down: rate(now.received - before.received), up: rate(now.sent - before.sent) };
}

/** /proc/mounts: whether / is mounted read-only, as Linux does when its storage fails. The last / is the one in use. */
export function readReadOnly(text: string | undefined): boolean | undefined {
  const root = (text ?? '').split('\n').map((line) => line.split(' ')).filter((fields) => fields[1] === '/').at(-1);
  return root?.[3]?.split(',').includes('ro');
}

/** The failed services, a line each beginning with its name, and "@ok" behind them if systemd answered. */
export function readFailed(text: string | undefined): string[] | undefined {
  const lines = (text ?? '').split('\n').map((line) => line.trim().split(/\s+/)[0]!).filter(Boolean);
  return lines.pop() === '@ok' ? lines.map((name) => name.replace(/\.service$/, '')) : undefined;
}

/** "Debian GNU/Linux 12 (bookworm)" → "12.0.0", as HomeKit's firmware revision wants it. */
export function firmwareRevision(system: string | undefined): string | undefined {
  const match = /\b(\d+)(?:\.(\d+))?(?:\.(\d+))?\b/.exec(system ?? '');
  return match ? [match[1], match[2] ?? '0', match[3] ?? '0'].join('.') : undefined;
}
