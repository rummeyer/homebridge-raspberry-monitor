/**
 * One Pi in HomeKit: an accessory with a service per thing it shows, as the
 * settings choose:
 *
 * - Temperature: a temperature sensor with the CPU temperature
 * - Alarm: a leak sensor that goes off when something is wrong
 * - Fan: the Pi's own fan and how hard it is driven, if it has one
 * - CPU and Memory: fans whose speed is the load, in %
 * - Storage: a humidity sensor whose humidity is how full it is
 * - Updates: an occupancy sensor, occupied while updates are waiting
 * - a switch per script, on while it runs
 * - Restart: a switch that restarts the Pi and turns itself off again
 *
 * While a Pi does not answer its sensors say they are not active, and keep
 * their last values.
 */
import type { API, Characteristic as CharacteristicType, PlatformAccessory, Service as ServiceType, WithUUID } from 'homebridge';

import type { PiMonitor } from './monitor.ts';
import { firmwareRevision } from './readings.ts';

/** How long a fan someone tapped, or the Restart switch, takes to go back. */
const BOUNCE_MS = 1000;

type FanKey = 'fan' | 'cpu' | 'memory';

/**
 * What the Home app calls a service by its type, in English and German. When
 * a Pi is added it may write these over the plugin's names, a number behind
 * all but the first; nobody means them.
 */
const GENERIC = /^(temperature sensor|temperatursensor|leak sensor|lecksensor|humidity sensor|feuchtigkeitssensor|fan|ventilator|occupancy sensor|belegungssensor|anwesenheitssensor|präsenzsensor|switch|schalter)( \d+)?$/i;

export const isGenericName = (name: unknown): boolean => typeof name === 'string' && GENERIC.test(name.trim());

export class PiAccessory {
  readonly #api: API;
  readonly #accessory: PlatformAccessory;
  readonly #monitor: PiMonitor;

  constructor(api: API, accessory: PlatformAccessory, monitor: PiMonitor) {
    this.#api = api;
    this.#accessory = accessory;
    this.#monitor = monitor;
    this.#setUp();
    monitor.on('update', () => this.refresh());
  }

  #setUp(): void {
    const { Service, Characteristic } = this.#api.hap;
    const sensors = this.#monitor.config.sensors;
    this.#accessory
      .getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'Raspberry Pi')
      .setCharacteristic(Characteristic.Model, 'Raspberry Pi');
    // The Home app seems to show an accessory as its first part, and the order
    // is settled when it is new: so the fan is there before it is known whether
    // there is one, and goes with the first reading if not.
    if (!sensors.fan) {
      this.#fanService('fan', 'Fan Speed', false);
    } else if (this.#accessory.services.length === 1) {
      this.#fanService('fan', 'Fan Speed', true);
    }
    this.#fanService('cpu', 'CPU', sensors.cpu);
    this.#fanService('memory', 'Memory', sensors.memory);
    this.#service(Service.TemperatureSensor, 'temperature', 'Temperature', sensors.temperature);
    this.#service(Service.LeakSensor, 'alarm', 'Alarm', sensors.alarm);
    this.#service(Service.HumiditySensor, 'storage', 'Storage', sensors.storage);
    const restart = this.#service(Service.Switch, 'restart', 'Restart', sensors.restart);
    restart?.updateCharacteristic(Characteristic.On, false);
    restart?.getCharacteristic(Characteristic.On).onSet(async (value) => {
      if (!value) {
        return;
      }
      this.#bounce(restart, Characteristic.On, () => false);
      try {
        await this.#monitor.restart();
      } catch {
        throw new this.#api.hap.HapStatusError(this.#api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
      }
    });
    this.#setUpScripts();
    if (!sensors.updates) {
      this.#service(Service.OccupancySensor, 'updates', 'Updates', false);
    }
    this.#choosePrimary();
  }

  /** A switch per script in the settings, on while it runs; those no longer there go. */
  #setUpScripts(): void {
    const { Service, Characteristic } = this.#api.hap;
    const { scripts } = this.#monitor.config;
    for (const service of [...this.#accessory.services]) {
      if (service.subtype?.startsWith('script:') && !scripts.some(({ name }) => service.subtype === `script:${name}`)) {
        this.#accessory.removeService(service);
      }
    }
    for (const script of scripts) {
      const running = (): boolean => this.#monitor.isRunning(script);
      const service = this.#service(Service.Switch, `script:${script.name}`, script.name, true)!;
      service.updateCharacteristic(Characteristic.On, running());
      service.getCharacteristic(Characteristic.On).onSet((value) => {
        if (value) {
          // Not waited for: HomeKit wants an answer now, and a script may take an hour.
          void this.#monitor.runScript(script);
        } else {
          // It cannot be stopped halfway.
          this.#bounce(service, Characteristic.On, running);
        }
      });
    }
  }

  /**
   * The part the Home app shows the Pi as while it is one tile: its fan, or
   * else a load. Never a switch, which a stray tap on the tile could press.
   */
  #choosePrimary(): void {
    const { Service } = this.#api.hap;
    const primary = this.#find(Service.Fanv2, 'fan') ?? this.#find(Service.Fanv2, 'cpu') ?? this.#find(Service.Fanv2, 'memory');
    for (const service of this.#accessory.services) {
      if (service.isPrimaryService !== (service === primary)) {
        service.setPrimaryService(service === primary);
      }
    }
  }

  /** Brings every service up to what the monitor knows. */
  refresh(): void {
    const { Service, Characteristic } = this.#api.hap;
    const { readings, problems, config, online } = this.#monitor;
    // Also for a Pi that has never answered.
    const alarm = this.#find(Service.LeakSensor, 'alarm');
    alarm?.updateCharacteristic(Characteristic.StatusActive, online);
    alarm?.updateCharacteristic(
      Characteristic.LeakDetected,
      problems.length ? Characteristic.LeakDetected.LEAK_DETECTED : Characteristic.LeakDetected.LEAK_NOT_DETECTED,
    );
    for (const script of config.scripts) {
      this.#find(Service.Switch, `script:${script.name}`)?.updateCharacteristic(Characteristic.On, this.#monitor.isRunning(script));
    }
    // Only a Pi with apt has this one.
    if (config.sensors.updates && this.#monitor.updates !== undefined) {
      const { OCCUPANCY_DETECTED, OCCUPANCY_NOT_DETECTED } = Characteristic.OccupancyDetected;
      this.#service(Service.OccupancySensor, 'updates', 'Updates', true)!
        .updateCharacteristic(Characteristic.OccupancyDetected, this.#monitor.updates ? OCCUPANCY_DETECTED : OCCUPANCY_NOT_DETECTED)
        .updateCharacteristic(Characteristic.StatusActive, online);
    }
    if (!readings) {
      this.#find(Service.TemperatureSensor, 'temperature')?.updateCharacteristic(Characteristic.StatusActive, false);
      this.#find(Service.HumiditySensor, 'storage')?.updateCharacteristic(Characteristic.StatusActive, false);
      return;
    }
    // Only now is it known for sure whether there is a fan.
    if (config.sensors.fan) {
      this.#fanService('fan', 'Fan Speed', readings.fan !== undefined);
      this.#choosePrimary();
    }

    const info = this.#accessory.getService(Service.AccessoryInformation)!;
    if (readings.model) {
      info.updateCharacteristic(Characteristic.Model, readings.model);
    }
    if (readings.serial) {
      info.updateCharacteristic(Characteristic.SerialNumber, readings.serial);
    }
    const firmware = firmwareRevision(readings.system);
    if (firmware) {
      info.updateCharacteristic(Characteristic.FirmwareRevision, firmware);
    }

    const temperature = this.#find(Service.TemperatureSensor, 'temperature');
    temperature?.updateCharacteristic(Characteristic.StatusActive, online && readings.temperature !== undefined);
    if (readings.temperature !== undefined) {
      temperature?.updateCharacteristic(Characteristic.CurrentTemperature, readings.temperature);
    }
    const storage = this.#find(Service.HumiditySensor, 'storage');
    storage?.updateCharacteristic(Characteristic.StatusActive, online && readings.storage !== undefined);
    if (readings.storage) {
      storage?.updateCharacteristic(Characteristic.CurrentRelativeHumidity, readings.storage.usedPercent);
    }
    for (const key of ['fan', 'cpu', 'memory'] as const) {
      const fan = this.#find(Service.Fanv2, key);
      if (fan) {
        const { active, speed } = this.#fan(key);
        fan.updateCharacteristic(Characteristic.Active, active);
        fan.updateCharacteristic(Characteristic.RotationSpeed, speed);
      }
    }
  }

  /** The Pi's fan is on while it turns; a load while the Pi answers, at 1 % at least, as at 0 % the Home app shows a fan off. */
  #fan(key: FanKey): { active: number; speed: number } {
    const readings = this.#monitor.online ? this.#monitor.readings : undefined;
    if (key === 'fan') {
      const fan = readings?.fan;
      return fan && fan.rpm > 0 ? { active: 1, speed: Math.max(1, fan.drive) } : { active: 0, speed: 0 };
    }
    const load = readings?.[key];
    return load === undefined ? { active: 0, speed: 0 } : { active: 1, speed: Math.max(1, load) };
  }

  /** A fan that shows something; tapping it changes nothing, so it goes back. */
  #fanService(key: FanKey, name: string, wanted: boolean): void {
    const { Service, Characteristic } = this.#api.hap;
    const fan = this.#service(Service.Fanv2, key, name, wanted);
    fan?.getCharacteristic(Characteristic.Active).onSet(() => this.#bounce(fan, Characteristic.Active, () => this.#fan(key).active));
    fan?.getCharacteristic(Characteristic.RotationSpeed).onSet(() => this.#bounce(fan, Characteristic.RotationSpeed, () => this.#fan(key).speed));
  }

  #find(type: WithUUID<typeof ServiceType>, subtype: string): ServiceType | undefined {
    return this.#accessory.getServiceById(type, subtype);
  }

  /**
   * The service of *type* and *subtype*, added if it is *wanted* and not
   * there, removed if it is there and not wanted. Named with
   * ConfiguredName, which is what the Home app shows. One the user renamed
   * in the Home app keeps its name; one the Home app named by its type gets
   * its own back.
   */
  #service(type: WithUUID<typeof ServiceType>, subtype: string, name: string, wanted: boolean): ServiceType | undefined {
    const { Characteristic } = this.#api.hap;
    const existing = this.#find(type, subtype);
    if (!wanted) {
      if (existing) {
        this.#accessory.removeService(existing);
      }
      return undefined;
    }
    const service = existing ?? this.#accessory.addService(type, name, subtype);
    if (!service.testCharacteristic(Characteristic.ConfiguredName)) {
      service.addOptionalCharacteristic(Characteristic.ConfiguredName);
    }
    const shown = service.getCharacteristic(Characteristic.ConfiguredName);
    if (!existing || isGenericName(shown.value)) {
      service.updateCharacteristic(Characteristic.Name, name);
      service.updateCharacteristic(Characteristic.ConfiguredName, name);
    }
    shown.onSet((given) => {
      if (isGenericName(given)) {
        this.#bounce(service, Characteristic.ConfiguredName, () => name);
      }
    });
    return service;
  }

  /** Puts a characteristic someone changed back to what it shows, a moment later. */
  #bounce(service: ServiceType, characteristic: WithUUID<new () => CharacteristicType>, value: () => boolean | number | string): void {
    setTimeout(() => service.updateCharacteristic(characteristic, value()), BOUNCE_MS);
  }
}
