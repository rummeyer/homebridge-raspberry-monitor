/**
 * The platform: an accessory and a monitor per Raspberry Pi in the settings,
 * and the dashboard if it is switched on.
 */
import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig } from 'homebridge';

import { PiAccessory } from './accessory.ts';
import { placeOf, readConfig } from './config.ts';
import type { PiConfig, PluginConfig } from './config.ts';
import { Dashboard } from './dashboard.ts';
import { PiMonitor } from './monitor.ts';
import { NOT_ALLOWED, Pi } from './pi.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.ts';
import { LocalShell, SshShell } from './shell.ts';

/** What is kept about the accessory between restarts. */
interface Context {
  /** The Pi's host key as first seen, "SHA256:…". */
  hostKey?: string;
}

export class RaspberryMonitorPlatform implements DynamicPlatformPlugin {
  readonly #log: Logging;
  readonly #api: API;
  readonly #config: PluginConfig;
  readonly #cached = new Map<string, PlatformAccessory>();
  readonly #monitors: PiMonitor[] = [];
  #dashboard: Dashboard | undefined;

  constructor(log: Logging, raw: PlatformConfig, api: API) {
    this.#log = log;
    this.#api = api;
    const { config, problems } = readConfig(raw);
    this.#config = config;
    for (const problem of problems) {
      log.error(`Left out: ${problem}`);
    }
    api.on('didFinishLaunching', () => void this.#launch());
    api.on('shutdown', () => {
      this.#dashboard?.close();
      for (const monitor of this.#monitors) {
        monitor.stop();
      }
    });
  }

  /** Homebridge replays cached accessories here before `didFinishLaunching`. */
  configureAccessory(accessory: PlatformAccessory): void {
    this.#cached.set(accessory.UUID, accessory);
  }

  async #launch(): Promise<void> {
    const keep = new Set<string>();
    for (const config of this.#config.pis) {
      const uuid = this.#api.hap.uuid.generate(`${PLUGIN_NAME}:pi:${placeOf(config)}`);
      keep.add(uuid);
      const cached = this.#cached.get(uuid);
      const accessory = cached ?? new this.#api.platformAccessory(config.name, uuid);
      const pi = this.#pi(config, accessory);
      const monitor = new PiMonitor(config, this.#log, pi);
      this.#monitors.push(monitor);
      new PiAccessory(this.#api, accessory, monitor);
      // With its parts already there, in their order.
      if (!cached) {
        this.#api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      }
      monitor.start(this.#config.pollSeconds * 1000);
      // Another Pi may be off now; it says so when the button is pressed.
      if (!config.host && (config.sensors.restart || (this.#config.dashboard && this.#config.dashboardRestart)) && !(await pi.mayRestart())) {
        this.#log.warn(`${config.name}: ${NOT_ALLOWED}`);
      }
    }
    const gone = [...this.#cached.values()].filter((accessory) => !keep.has(accessory.UUID));
    if (gone.length) {
      this.#api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, gone);
    }
    if (!this.#config.pis.length) {
      this.#log.warn('No Raspberry Pi set up yet: add one in the settings');
    }
    if (this.#config.dashboard) {
      const dashboard = new Dashboard(this.#monitors, this.#config.dashboardRestart);
      try {
        await dashboard.listen(this.#config.dashboardPort);
        this.#dashboard = dashboard;
        this.#log.info(`Dashboard on port ${this.#config.dashboardPort}`);
      } catch (error) {
        this.#log.error(`Dashboard: port ${this.#config.dashboardPort} cannot be used (${(error as Error).message}); running on without it`);
      }
    }
  }

  #pi(config: PiConfig, accessory: PlatformAccessory): Pi {
    if (!config.host) {
      return new Pi(new LocalShell());
    }
    const context = accessory.context as Context;
    const known = {
      get: () => context.hostKey,
      set: (hostKey: string) => {
        if (context.hostKey !== hostKey) {
          context.hostKey = hostKey;
          this.#api.updatePlatformAccessories([accessory]);
        }
      },
    };
    return new Pi(new SshShell(config, known), { ...config, slow: new SshShell(config, known) });
  }
}
