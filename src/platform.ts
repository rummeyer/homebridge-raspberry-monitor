/**
 * The platform: the accessory and the monitor of the Pi this runs on, and
 * the dashboard if it is switched on.
 */
import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig } from 'homebridge';

import { PiAccessory } from './accessory.ts';
import { readConfig } from './config.ts';
import type { PluginConfig } from './config.ts';
import { Dashboard } from './dashboard.ts';
import { PiMonitor } from './monitor.ts';
import { mayRestart, NOT_ALLOWED } from './restart.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.ts';

export class RaspberryMonitorPlatform implements DynamicPlatformPlugin {
  readonly #log: Logging;
  readonly #api: API;
  readonly #config: PluginConfig;
  readonly #cached = new Map<string, PlatformAccessory>();
  readonly #monitor: PiMonitor;
  #dashboard: Dashboard | undefined;

  constructor(log: Logging, raw: PlatformConfig, api: API) {
    this.#log = log;
    this.#api = api;
    this.#config = readConfig(raw);
    this.#monitor = new PiMonitor(this.#config, log);
    api.on('didFinishLaunching', () => void this.#launch());
    api.on('shutdown', () => {
      this.#dashboard?.close();
      this.#monitor.stop();
    });
  }

  /** Homebridge replays cached accessories here before `didFinishLaunching`. */
  configureAccessory(accessory: PlatformAccessory): void {
    this.#cached.set(accessory.UUID, accessory);
  }

  async #launch(): Promise<void> {
    // Not from the name, so renaming the Pi in the settings keeps the accessory.
    const uuid = this.#api.hap.uuid.generate(`${PLUGIN_NAME}:this`);
    let accessory = this.#cached.get(uuid);
    if (!accessory) {
      accessory = new this.#api.platformAccessory(this.#config.name, uuid);
      this.#api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    }
    new PiAccessory(this.#api, accessory, this.#monitor);
    this.#monitor.start(this.#config.pollSeconds * 1000);

    if ((this.#config.sensors.restart || (this.#config.dashboard && this.#config.dashboardRestart)) && !(await mayRestart())) {
      this.#log.warn(NOT_ALLOWED);
    }
    if (this.#config.dashboard) {
      const dashboard = new Dashboard(this.#monitor, this.#config.dashboardRestart);
      try {
        await dashboard.listen(this.#config.dashboardPort);
        this.#dashboard = dashboard;
        this.#log.info(`Dashboard on port ${this.#config.dashboardPort}`);
      } catch (error) {
        this.#log.error(`Dashboard: port ${this.#config.dashboardPort} cannot be used (${(error as Error).message}); running on without it`);
      }
    }
  }
}
