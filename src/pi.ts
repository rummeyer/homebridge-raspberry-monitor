/**
 * Reads a Raspberry Pi with one small shell script, the same on this machine
 * and over SSH: files Linux keeps under /proc and /sys, and `vcgencmd`, which
 * comes with Raspberry Pi OS. No root. What is not there — no fan, no
 * `vcgencmd`, as in a container — is left undefined.
 */
import { cpuLoad, readCpuTimes, readFan, readMemory, readNumber, readStorage, readString, readSystem, readTemperature, readThrottled, readUptime } from './readings.ts';
import type { Script } from './config.ts';
import type { CpuTimes, Readings } from './readings.ts';
import { ConnectionLost } from './shell.ts';
import type { Shell } from './shell.ts';

/**
 * Writes "@@ name" and then what is there under that name, for each part.
 * *root* is where /proc, /sys and /etc are; a folder in the tests. The hwmon
 * numbers change from one start to the next, so those go by their name.
 */
export const script = (root = ''): string => `R="${root}"
part() { printf "\\n@@ %s\\n" "$1"; }
show() { part "$1"; cat "$R$2" 2>/dev/null; }
show model /proc/device-tree/model
show serial /proc/device-tree/serial-number
show system /etc/os-release
show uptime /proc/uptime
show temperature /sys/class/thermal/thermal_zone0/temp
show memory /proc/meminfo
part cpu; head -n 1 "$R/proc/stat" 2>/dev/null
for h in "$R"/sys/class/hwmon/hwmon*; do
  h=\${h#"$R"}
  case "$(cat "$R$h/name" 2>/dev/null)" in
    pwmfan) show rpm "$h/fan1_input"; show pwm "$h/pwm1" ;;
    rpi_volt) show voltage "$h/in0_lcrit_alarm" ;;
  esac
done
part disk; stat -f -c "%S %b %f %a" "$R/" 2>/dev/null
part throttled; vcgencmd get_throttled 2>/dev/null
exit 0`;

/** The script's answer, by part; anything before the first, such as a greeting, is left out. */
export function parts(output: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const block of output.split(/^@@ /m).slice(1)) {
    const end = block.indexOf('\n');
    found[block.slice(0, end)] = block.slice(end + 1);
  }
  return found;
}

export const NOT_ALLOWED = 'may not be restarted: give the user the right as the README says under "Restarting a Pi"';

export const NOT_ALLOWED_SCRIPT = 'may not run as administrator: give the user the right as the README says under "Scripts"';

/** How long a script may take. */
export const SCRIPT_MS = 60 * 60_000;
/** How long the question for updates may take, on a slow Pi. */
const UPDATES_MS = 3 * 60_000;

/** Runs *command* and writes how it ended and the last lines it wrote, whatever that was. */
export const wrapped = (command: string): string => `export LC_ALL=C
out=$( { ${command}
} 2>&1 )
printf '@@ exit\\n%s\\n@@ output\\n' "$?"
printf '%s\\n' "$out" | tail -n 5`;

export class Pi {
  readonly #shell: Shell;
  /** Another connection for what takes long, so a reading that gets no answer does not cut it off. */
  readonly #slow: Shell;
  readonly #password?: string;
  readonly #script: string;
  readonly #now: () => number;
  #cpu: CpuTimes | undefined;

  constructor(shell: Shell, { password, root = '', now = Date.now, slow = shell }: { password?: string; root?: string; now?: () => number; slow?: Shell } = {}) {
    this.#shell = shell;
    this.#slow = slow;
    this.#password = password;
    this.#script = script(root);
    this.#now = now;
  }

  async read(): Promise<Readings> {
    const got = parts(await this.#shell.run(this.#script));
    const times = readCpuTimes(got.cpu);
    const cpu = cpuLoad(this.#cpu, times);
    this.#cpu = times;
    const [bsize, blocks, bfree, bavail] = (got.disk ?? '').trim().split(' ').map(Number);
    const firmware = readThrottled(got.throttled?.trim());
    const lowVoltage = readNumber(got.voltage);
    return {
      model: readString(got.model),
      serial: readString(got.serial),
      system: readSystem(got.system),
      uptimeSeconds: readUptime(got.uptime),
      temperature: readTemperature(got.temperature),
      fan: readFan(got.rpm, got.pwm),
      cpu,
      ...readMemory(got.memory),
      storage: bsize && blocks ? readStorage({ bsize, blocks, bfree: bfree ?? 0, bavail: bavail ?? 0 }) : undefined,
      // The kernel remembers a dip between two readings; the firmware says only what is so now.
      throttling: firmware || lowVoltage !== undefined ? { underVoltage: Boolean(firmware?.underVoltage || lowVoltage), slowed: firmware?.slowed ?? false } : undefined,
      at: this.#now(),
    };
  }

  /** Whether the right to restart is there, without restarting. With a password, sudo is given that. */
  async mayRestart(): Promise<boolean> {
    return Boolean(this.#password) || this.#shell.run('sudo -n -l shutdown -r now').then(() => true, () => false);
  }

  async restart(): Promise<void> {
    try {
      // -n: fail rather than wait for a password nobody types
      await (this.#password ? this.#shell.run('sudo -S -p "" shutdown -r now', `${this.#password}\n`) : this.#shell.run('sudo -n shutdown -r now'));
    } catch (error) {
      // It may be gone before it could say that it goes.
      if (!(error instanceof ConnectionLost)) {
        throw /^the command ended|^Command failed/.test((error as Error).message) ? new Error(NOT_ALLOWED) : error;
      }
    }
  }

  /** Runs a script to its end; fails with the last line it wrote if it did. */
  async run({ command, sudo }: Script): Promise<void> {
    const withPassword = sudo && this.#password;
    // -n: fail rather than wait for a password nobody types
    const full = sudo ? `sudo ${withPassword ? '-S -p ""' : '-n'} ${command}` : command;
    const got = parts(await this.#slow.run(wrapped(full), withPassword ? `${this.#password}\n` : '', SCRIPT_MS));
    const code = got.exit?.trim();
    if (code !== '0') {
      const line = got.output?.trim().split('\n').at(-1)?.trim() ?? '';
      throw new Error(/^sudo: /.test(line) && !withPassword ? NOT_ALLOWED_SCRIPT : line.slice(0, 200) || `it ended with ${code}`);
    }
  }

  /** How many packages have an update waiting, as of the last `apt update`, which Raspberry Pi OS does daily; undefined without apt. */
  async updates(): Promise<number | undefined> {
    const output = await this.#slow.run('LC_ALL=C apt-get -s -o Debug::NoLocking=1 dist-upgrade 2>/dev/null || echo none', '', UPDATES_MS);
    return /^none$/m.test(output) ? undefined : (output.match(/^Inst /gm)?.length ?? 0);
  }

  close(): void {
    this.#shell.close();
    this.#slow.close();
  }
}
