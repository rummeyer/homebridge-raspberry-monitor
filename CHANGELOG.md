# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [semantic versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The Raspberry Pi Homebridge runs on as a HomeKit accessory: CPU
  temperature, its fan, CPU and memory load, and how full the storage is.
- An alarm, as a leak sensor, when the fan stops though it should turn, the
  CPU gets too hot, the power supply is too weak or the storage is nearly full.
- A dashboard in the Home look, and a settings page.
- Restarting the Pi, from a button on the dashboard or a switch in HomeKit;
  both off at first, and only once Homebridge is given the right to it.
