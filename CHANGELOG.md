# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [semantic versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1] — 2026-12-25

### Fixed

- A reading that fails on the Homebridge machine itself is logged in one short
  line, such as "no answer within 10 s", as over SSH. It had the whole shell
  script in it.

## [1.0.0] — 2026-12-24

The first stable version, on npm: what it does and its settings are those of
0.6.3, and stay compatible from here on.

## [0.6.3] — 2026-12-24

### Fixed

- Over SSH: after a command that got no answer in time, the next one could fail
  as well, with "Not connected".

## [0.6.2] — 2026-12-24

### Fixed

- Settings: the checkboxes were cut off at the left edge in the Homebridge UI.

## [0.6.1] — 2026-12-24

### Changed

- Settings: the accessories line up, with shorter descriptions, and it is clear
  what Updates stands for.

## [0.6.0] — 2026-12-24

### Added

- Two alarms: when the storage can only be read, as when an SD card or SSD
  fails, and when a service has failed, with its name. Both are on at first.
- On the dashboard: the power draw of a Raspberry Pi 5, the network traffic, the
  services, the CPU's clock and what is swapped out.

### Changed

- Fan Speed is the accessory's first and main part, or CPU on a Pi without a
  fan, rather than the temperature. For the new order the Home app sees each Pi
  as a new accessory: its room, names and automations have to be set once more.

### Removed

- Scripts as switches, the Restart switch and the buttons on the dashboard. The
  plugin only reads now, and needs no administrator rights: remove any you gave
  it for these, in `/etc/sudoers.d/homebridge-restart` and
  `homebridge-pi-update`. The sensor for waiting updates stays.

## [0.4.2] — 2026-12-22

The first release.

### Added

- Raspberry Pis as HomeKit accessories, the one Homebridge runs on and others
  over SSH: CPU temperature, fan, CPU and memory load, and how full the
  storage is.
- An alarm for each, as a leak sensor, when the fan stops though it should
  turn, the CPU gets too hot, the power supply is too weak, the storage is
  nearly full or another Pi does not answer.
- A dashboard in the Home look, and a settings page.
- Scripts of your own as switches, and as buttons on the dashboard.
- An occupancy sensor for waiting updates, off at first.
- Restarting a Pi, from a button on the dashboard or a switch in HomeKit; both
  off at first.
