<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/icon.png" alt="" width="120" height="120">
</p>

<h1 align="center">homebridge-raspberry-monitor</h1>

<p align="center">
  Your <b>Raspberry Pis</b> in the Apple Home app &mdash; the one Homebridge runs on, and others over SSH: temperature, fan, CPU, memory and storage, and an <b>alarm</b> when the fan stops or it gets too hot. With a dashboard of its own.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/homebridge-raspberry-monitor"><img src="https://img.shields.io/npm/v/homebridge-raspberry-monitor?label=npm" alt="npm"></a>
  <a href="https://www.npmjs.com/package/homebridge-raspberry-monitor"><img src="https://img.shields.io/npm/dt/homebridge-raspberry-monitor" alt="Downloads"></a>
  <a href="https://github.com/rummeyer/homebridge-raspberry-monitor/actions/workflows/build.yml"><img src="https://github.com/rummeyer/homebridge-raspberry-monitor/actions/workflows/build.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/rummeyer/homebridge-raspberry-monitor/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue" alt="Licence"></a>
  <img src="https://img.shields.io/badge/homebridge-%E2%89%A5%202.0.0-purple" alt="Homebridge 2.0.0+">
  <img src="https://img.shields.io/badge/node-22%20%7C%2024%20%7C%2026-green" alt="Node 22, 24 or 26">
  <img src="https://img.shields.io/badge/Raspberry%20Pi-OS-c51a4a?logo=raspberrypi&logoColor=white" alt="Raspberry Pi OS">
</p>

<p align="center">
  <a href="https://buymeacoffee.com/rummeyer"><img src="https://img.shields.io/badge/donate-Buy%20Me%20a%20Coffee-yellow" alt="Buy Me a Coffee"></a>
</p>

---

**Why this exists:** one day the fan of my Raspberry Pi 5 stood still. The Pi
drove it at full speed, but it reported **0 rpm**; the CPU was at **86 °C** and
**throttling**, slowing itself down so as not to overheat. Homebridge ran on as
if nothing was wrong, and nothing told me. I only noticed by looking at the fan.
After switching the Pi off and on again it turned, and the CPU was back to
between 60 and 72 °C.

This plugin would have told me: when the **fan stops** or the Pi gets **too
hot**, an alarm reaches your phone as a **critical alert** from HomeKit. It also
goes off when the **power supply** is too weak, the **SD card or SSD** is nearly
full, or another Pi **does not answer**.

**Nothing to install on a Pi.** Everything comes from files Linux keeps anyway,
and from `vcgencmd`, which is part of Raspberry Pi OS. The Pi Homebridge runs
on is read directly, any other over SSH. No daemon, no
cloud. And a **dashboard** shows it all in the look of Apple's Home app.

<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/dashboard-home.png" alt="The dashboard in the Home look with two Raspberry Pis, each with tiles for the alarm, temperature, fan, CPU, memory, storage and power supply, and a Restart button" width="760">
</p>

## Contents

- [In the Home app](#in-the-home-app)
- [Dashboard](#dashboard)
- [Requirements](#requirements)
- [Installation](#installation)
- [Setting up](#setting-up)
- [Restarting a Pi](#restarting-a-pi)
- [Scripts](#scripts)
- [Settings](#settings)
- [Troubleshooting](#troubleshooting)
- [More monitors](#more-monitors)
- [Support](#support)
- [Licence](#licence)

## In the Home app

Each Pi is one accessory. Every part can be switched on or off in the settings.

| Part | Shows as | What it does |
| --- | --- | --- |
| **Temperature** | Temperature sensor | The CPU temperature |
| **Alarm** | Leak sensor | Goes off when something is wrong, see below |
| **Fan Speed** | Fan | The Pi's own fan: on while it turns, its speed how hard it is driven. Only with a fan on the Pi's fan connector. |
| **CPU** | Fan | Its speed is the CPU load, in % |
| **Memory** | Fan | Its speed is the memory in use, in % |
| **Storage** | Humidity sensor | Its humidity is how full the SD card or SSD is, in % |
| **Your scripts** | Switch | One each, on while it runs; see [Scripts](#scripts) |
| **Updates** | Occupancy sensor | Occupied while updates are waiting. Looks every hour and installs nothing. Off until you switch it on. |
| **Restart** | Switch | Restarts the Pi, and turns itself off again. Off until you switch it on in the settings; see [Restarting a Pi](#restarting-a-pi). |

HomeKit has no service for a load or a fill level, so a fan and a humidity
sensor stand in. Tapping a fan changes nothing; it goes back.

The main part, for the Pi as one tile, is **Fan Speed**, or **CPU** without a fan.

### The alarm

| Reason | Goes off | Is over |
| --- | --- | --- |
| **Fan stopped** | It is driven, but reports 0 turns for 30 s | Once it turns |
| **Too hot** | 80 °C or more, or the CPU slowed down by heat, for 30 s | 5 °C below the limit |
| **Low voltage** | At once | After 5 minutes without |
| **Storage nearly full** | 90 % or more | 2 % below the limit |
| **Does not answer** | Another Pi is silent for 3 minutes | Once it answers |
| **A script fails** | At once | Once it is run again, or after an hour |

The reason is in the log and on the dashboard. The limits are in the settings,
and each reason can be switched off there, under *Alarm triggers*. Switch **The fan
stops** off for a fan that has no speed signal: it always reports 0 turns.

The Pi Homebridge runs on cannot report that it is off or has crashed. For
that, watch it from another machine.

### Ideas for automations

- *When the Alarm detects a leak* — notify everyone at home.
- *When the Temperature rises above 70 °C* — turn on a fan on a smart plug.
- *When the CPU fan runs above 80 %* — turn on a light, to see a long job.

## Dashboard

A web page with everything each Pi reads, without logging in to Homebridge. It
opens in the **Home** look, after Apple's Home app; the button at the top right
switches to **light** and **dark**. It updates itself every five seconds and changes
nothing, unless you switch on the buttons for [Restart](#restarting-a-pi) and
[your scripts](#scripts).

Tick **Dashboard** under *General* in the settings, save, and restart the child
bridge. The link appears under the switch: `http://<your Homebridge machine>:8585/`. Do not
forward the port to the internet.

<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/dashboard-phone.png" alt="The dashboard on a phone: two tiles side by side" height="420">
  &nbsp;
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/dashboard-dark.png" alt="The dashboard in dark mode" height="420">
</p>

## Requirements

- **Homebridge 2** and **Node.js 22.18, 24 or 26**, on a Raspberry Pi or any
  other machine
- Raspberry Pi OS or another Linux on each Pi. Tested on a Raspberry Pi 5 with
  Raspberry Pi OS 12. Without `vcgencmd`, as in a container, the slowing down
  by heat is not seen; the rest works.
- For another Pi, SSH switched on there: `sudo raspi-config` → *Interface
  Options* → *SSH*

## Installation

Search for **Raspberry Monitor** under *Plugins* in the Homebridge UI and
install it, or:

```bash
npm install -g homebridge-raspberry-monitor
```

Run it as a **child bridge**, so a Pi that does not answer never slows down the
rest of Homebridge: the plugin's bridge settings in the Homebridge UI, or
`"_bridge"` in config.json.

## Setting up

**1. The Pi Homebridge runs on** is there already: open the plugin's settings
and save. Not on a Pi? Enter the **Host** of one.

**2. Another Pi.** **+ Add** it, and fill in its host, username and password.
To do without a password, use a private key under *Advanced*.

**3. The Home app.** Restart the child bridge and add it with its code or QR
code from the Homebridge UI. Each Pi appears as one accessory; *Show as Separate
Tiles* in its settings puts each sensor on a tile of its own.

**4. Critical alerts.** To be alerted while the phone is silent, allow them for
the Alarm in its notification settings in the Home app.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/settings-dark.png">
    <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/settings-light.png" alt="The plugin's settings: a Raspberry Pi picked from a list with Add and Delete, its name and host, the accessories as tick boxes, the alarm limits, the scripts, and General with the dashboard" width="560">
  </picture>
</p>

## Restarting a Pi

A Pi can be restarted from a button on the dashboard, from a switch in the Home
app, or both. Both are off at first. Switch on, in the settings:

- **Buttons on the dashboard** under *General*, which brings your
  [scripts](#scripts) along. A button needs a
  second press within four seconds, and answers only devices on the home
  network. The page has no login, so anyone on your network can press it.
- **Restart** under a Pi's *Accessories*, for the Home app and Siri. Keep it out
  of scenes.

**The Pi Homebridge runs on** has to allow it first, for Homebridge may not
restart it by itself. Give it the right to exactly this one command, in a
terminal on the Pi:

```sh
echo 'homebridge ALL=(root) NOPASSWD: /usr/sbin/shutdown -r now' | sudo tee /etc/sudoers.d/homebridge-restart
sudo chmod 440 /etc/sudoers.d/homebridge-restart
sudo visudo -c
```

The last line checks the file and should say it is OK. `homebridge` is the user
Homebridge runs as; `ps -o user= -C homebridge` shows it if yours differs.
Nothing else is allowed by it. To take it back:
`sudo rm /etc/sudoers.d/homebridge-restart`.

**Another Pi** with a password in the settings needs nothing more, if its user
may use `sudo`. With a private key, do the same there, with the name of the
user you log in as in place of `homebridge`.

If the right is missing, the log and the dashboard say so.

## Scripts

Anything that runs on a Pi can be a switch in the Home app, and a button on the
dashboard with **Buttons on the dashboard**: updating it, a backup, restarting a
service. It runs when you switch it on, never by itself. **+ Add script** in the
Pi's settings, with a name and the command.

The switch is on while the script runs, for an hour at most, and cannot stop it
halfway. If the script fails, the alarm goes off, and the log says why.

The checkbox before a script turns it off for a while: its switch and its button
go, its settings stay. Back on, the switch is a new one to the Home app, so
automations with it have to be set again.

Scripts run as the user Homebridge runs as, or the one you log in as. Tick
**sudo** for a command that needs an administrator. With a password in the
settings, that is all, if the user may use `sudo`; without one, give the user
the right to exactly that command, as below.

### Example: a switch that updates the Pi

An update may restart Homebridge itself, so let the system run it, not
Homebridge. In a terminal on the Pi, create the script, which only root can
change:

```sh
sudo tee /usr/local/sbin/pi-update >/dev/null <<'EOF'
#!/bin/sh
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold dist-upgrade
apt-get -y autoremove
EOF
sudo chmod 755 /usr/local/sbin/pi-update
```

Then the service that runs it, and the right to start that one:

```sh
sudo tee /etc/systemd/system/pi-update.service >/dev/null <<'EOF'
[Unit]
Description=Update the Raspberry Pi

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/pi-update
EOF
sudo systemctl daemon-reload

echo 'homebridge ALL=(root) NOPASSWD: /usr/bin/systemctl start pi-update.service' | sudo tee /etc/sudoers.d/homebridge-pi-update
sudo chmod 440 /etc/sudoers.d/homebridge-pi-update
sudo visudo -c
```

In the settings, add a script named `Update` with the command
`systemctl start pi-update.service`, and tick **sudo**. What the last update did:
`journalctl -u pi-update`.

> [!CAUTION]
> Never give the right to a script its user can change: whoever changes it is
> root. And keep such switches out of scenes.

## Settings

Without any, the plugin shows the Pi Homebridge runs on. **+ Add** adds another
one, read over SSH.

| For each Pi, in `pis` | Default | |
| --- | --- | --- |
| `name` | `Raspberry Pi` | On the dashboard, and in HomeKit when it is first added |
| `host` | none | Its address. Left out, it is the machine Homebridge runs on, which needs no login. |
| `port` | `22` | Its SSH port |
| `username` | none | Who logs in there |
| `password` | none | Kept in the Homebridge config |
| `privateKey` | none | The path of a key on the Homebridge machine, without a passphrase, in place of a password |
| `hostKey` | the first seen | See below |
| `sensors` | all on | `temperature`, `alarm`, `fan`, `cpu`, `memory`, `storage`; and `restart` and `updates`, which are off |
| `alarms` | all on | `fan`, `heat`, `power`, `storage`, `offline`, `script` |
| `scripts` | none | Each with a `name`, a `command` and, if it needs an administrator, `"sudo": true`; `"enabled": false` turns one off |
| `maxTemperature` | `80` | Too hot from, in °C |
| `maxStorage` | `90` | Nearly full from, in % |

| For all | Default | |
| --- | --- | --- |
| `pollSeconds` | `15` | How often each Pi is read, at least 5 |
| `dashboard` | `false` | The dashboard |
| `dashboardPort` | `8585` | Its port |
| `dashboardRestart` | `false` | Its buttons, for Restart and the scripts |

```json
{
  "platform": "RaspberryMonitor",
  "pis": [
    { "name": "Raspberry Pi" },
    { "name": "Attic", "host": "192.168.1.30", "username": "pi", "privateKey": "/var/lib/homebridge/.ssh/id_ed25519" }
  ],
  "dashboard": true
}
```

**The host key** tells one Pi from an impostor. The plugin remembers it from the
first connection and sends no password to a Pi with another one. After you set
a Pi up anew its key is a new one; the log then shows it, to enter as **Host
key** under *Advanced*.

**After a refused login** the plugin waits five minutes before it tries again,
so the Pi does not lock it out. Restart the child bridge to try at once.

## Troubleshooting

**"it refused the login"**: check the username and the password or key. After
correcting them, restart the child bridge to try at once.

**"its host key is not the one known"**: the Pi was set up anew, or another
device has its address. If you know why, enter the key from the log as **Host
key** under *Advanced*.

**"may not be restarted"**: the right is missing, see
[Restarting a Pi](#restarting-a-pi).

**The fan alarm goes off although the fan turns**: the fan has no speed signal.
Switch off **The fan stops** under *Alarm triggers*.

**"may not run as administrator"**: the right for that command is missing or
not the same to the letter, see [Scripts](#scripts).

**The dashboard does not open**: is **Dashboard** ticked, and the child bridge
restarted since? The log says `Dashboard on port 8585` when it is up, or why the
port could not be used.

## More monitors

- [**Appliance Monitor**](https://github.com/rummeyer/homebridge-appliance-monitor)
  — a washing machine, dryer or coffee machine on a smart plug
- [**Connection Monitor**](https://github.com/rummeyer/homebridge-connection-monitor)
  — whether the router, the internet or a phone answers, and how fast
- [**Synology Monitor**](https://github.com/rummeyer/homebridge-synology-monitor)
  — a Synology NAS: power, temperature, storage health and updates

## Support

Questions and bugs: [GitHub issues](https://github.com/rummeyer/homebridge-raspberry-monitor/issues).
When something does not work, the log lines of the child bridge help most.

If the plugin is useful to you, you can support its development:

<p>
  <a href="https://buymeacoffee.com/rummeyer"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?logo=buymeacoffee&logoColor=000" alt="Buy Me a Coffee"></a>
</p>

The Homebridge UI shows the same link behind the plugin's **Donate** button.

## Licence

MIT. Raspberry Pi is a trademark of Raspberry Pi Ltd; this plugin is not made
by or affiliated with it.
