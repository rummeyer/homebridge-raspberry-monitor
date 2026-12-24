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
 *
 * While a Pi does not answer its sensors say they are not active, and keep
 * their last values.
 */
import type { API, Characteristic as CharacteristicType, PlatformAccessory, Service as ServiceType, WithUUID } from 'homebridge';

import type { PiMonitor } from './monitor.ts';
import { firmwareRevision } from './readings.ts';

/** How long a fan someone tapped takes to go back. */
const BOUNCE_MS = 1000;

type FanKey = 'fan' | 'cpu' | 'memory';

/**
 * What the Home app calls a service by its type, in English and German. When
 * a Pi is added it may write these over the plugin's names, a number behind
 * all but the first; nobody means them.
 */
const GENERIC = /^(temperature sensor|temperatursensor|leak sensor|lecksensor|humidity sensor|feuchtigkeitssensor|fan|ventilator|occupancy sensor|belegungssensor|anwesenheitssensor|präsenzsensor)( \d+)?$/i;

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
    // Before 0.5.0 there were switches, for Restart and scripts.
    for (const service of this.#accessory.services.filter(({ UUID }) => UUID === Service.Switch.UUID)) {
      this.#accessory.removeService(service);
    }
    if (!sensors.updates) {
      this.#service(Service.OccupancySensor, 'updates', 'Updates', false);
    }
    this.#choosePrimary();
  }

  /**
   * The part the Home app shows the Pi as while it is one tile: its fan, or
   * else a load.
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
