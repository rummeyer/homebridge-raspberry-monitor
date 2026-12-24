/**
 * Reads a Raspberry Pi with one small shell script, the same on this machine
 * and over SSH: files Linux keeps under /proc and /sys, and `vcgencmd`, which
 * comes with Raspberry Pi OS, and `systemctl`. No root. What is not there — no fan, no
 * `vcgencmd`, as in a container — is left undefined.
 */
import {
  cpuLoad, networkSpeed, readClock, readCpuTimes, readFailed, readFan, readMemory, readNumber, readReadOnly, readStorage, readString, readSystem, readTemperature, readThrottled,
  readTraffic, readUptime, readWatts,
} from './readings.ts';
import type { CpuTimes, Readings, Traffic } from './readings.ts';
import type { Shell } from './shell.ts';

/**
 * Writes "@@ name" and then what is there under that name, for each part.
 * *root* is where /proc, /sys and /etc are; a folder in the tests. The hwmon
 * numbers change from one start to the next, so those go by their name. Only
 * a real network card has a device; Docker's and the like do not.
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
show clock /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq
show maxclock /sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq
show mounts /proc/mounts
part cpu; head -n 1 "$R/proc/stat" 2>/dev/null
for h in "$R"/sys/class/hwmon/hwmon*; do
  h=\${h#"$R"}
  case "$(cat "$R$h/name" 2>/dev/null)" in
    pwmfan) show rpm "$h/fan1_input"; show pwm "$h/pwm1" ;;
    rpi_volt) show voltage "$h/in0_lcrit_alarm" ;;
  esac
done
part network
for n in "$R"/sys/class/net/*; do
  [ -e "$n/device" ] && echo "$(cat "$n/statistics/rx_bytes") $(cat "$n/statistics/tx_bytes")" 2>/dev/null
done
part disk; stat -f -c "%S %b %f %a" "$R/" 2>/dev/null
part throttled; vcgencmd get_throttled 2>/dev/null
part watts; vcgencmd pmic_read_adc 2>/dev/null
part failed; LC_ALL=C systemctl list-units --state=failed --type=service --plain --no-legend 2>/dev/null && echo @ok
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

/** How long the question for updates may take, on a slow Pi. */
const UPDATES_MS = 3 * 60_000;

export class Pi {
  readonly #shell: Shell;
  /** Another connection for what takes long, so a reading that gets no answer does not cut it off. */
  readonly #slow: Shell;
  readonly #script: string;
  readonly #now: () => number;
  #cpu: CpuTimes | undefined;
  #traffic: Traffic | undefined;

  constructor(shell: Shell, { root = '', now = Date.now, slow = shell }: { root?: string; now?: () => number; slow?: Shell } = {}) {
    this.#shell = shell;
    this.#slow = slow;
    this.#script = script(root);
    this.#now = now;
  }

  async read(): Promise<Readings> {
    const got = parts(await this.#shell.run(this.#script));
    const times = readCpuTimes(got.cpu);
    const cpu = cpuLoad(this.#cpu, times);
    this.#cpu = times;
    const uptimeSeconds = readUptime(got.uptime);
    const traffic = readTraffic(got.network, uptimeSeconds);
    const network = networkSpeed(this.#traffic, traffic);
    this.#traffic = traffic;
    const [bsize, blocks, bfree, bavail] = (got.disk ?? '').trim().split(' ').map(Number);
    const firmware = readThrottled(got.throttled?.trim());
    const lowVoltage = readNumber(got.voltage);
    return {
      model: readString(got.model),
      serial: readString(got.serial),
      system: readSystem(got.system),
      uptimeSeconds,
      temperature: readTemperature(got.temperature),
      fan: readFan(got.rpm, got.pwm),
      cpu,
      ...readMemory(got.memory),
      storage: bsize && blocks ? readStorage({ bsize, blocks, bfree: bfree ?? 0, bavail: bavail ?? 0 }) : undefined,
      // The kernel remembers a dip between two readings; the firmware says only what is so now.
      throttling: firmware || lowVoltage !== undefined ? { underVoltage: Boolean(firmware?.underVoltage || lowVoltage), slowed: firmware?.slowed ?? false } : undefined,
      clock: readClock(got.clock, got.maxclock),
      watts: readWatts(got.watts),
      network,
      readOnly: readReadOnly(got.mounts),
      failedServices: readFailed(got.failed),
      at: this.#now(),
    };
  }

  /** How many packages have an update waiting, as of the last `apt update`, which Raspberry Pi OS does daily; undefined without apt. */
  async updates(): Promise<number | undefined> {
    const output = await this.#slow.run('LC_ALL=C apt-get -s -o Debug::NoLocking=1 dist-upgrade 2>/dev/null || echo none', UPDATES_MS);
    return /^none$/m.test(output) ? undefined : (output.match(/^Inst /gm)?.length ?? 0);
  }

  close(): void {
    this.#shell.close();
    this.#slow.close();
  }
}
