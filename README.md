<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/icon.png" alt="" width="120" height="120">
</p>

<h1 align="center">homebridge-raspberry-monitor</h1>

<p align="center">
  Your <b>Raspberry Pis</b> in the Apple Home app &mdash; the one Homebridge runs on, and others over SSH: temperature, fan, CPU, memory and storage, and an <b>alarm</b> when the fan stops or it gets too hot. With a dashboard of its own.
</p>

---

A Raspberry Pi whose fan has stopped goes on running, only hot and slow, and
nobody notices. This plugin does: the alarm reaches your phone as a **critical
alert** from HomeKit.

**Nothing to install on a Pi.** Everything comes from files Linux keeps anyway,
and from `vcgencmd`, which is part of Raspberry Pi OS. The Pi Homebridge runs
on is read directly, any other over SSH. No daemon, no cloud.

<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/dashboard-home.png" alt="The dashboard in the Home look, with tiles for the alarm, temperature, fan, CPU, memory, storage and power supply" width="760">
</p>

## In the Home app

Each Pi is one accessory. Every part can be switched on or off in the settings.

| Part | Shows as | What it does |
| --- | --- | --- |
| **Temperature** | Temperature sensor | The CPU temperature |
| **Alarm** | Leak sensor | Goes off when something is wrong, see below |
| **Fan** | Fan | The Pi's own fan: on while it turns, its speed how hard it is driven. Only with a fan on the Pi's fan connector. |
| **CPU** | Fan | Its speed is the CPU load, in % |
| **Memory** | Fan | Its speed is the memory in use, in % |
| **Storage** | Humidity sensor | Its humidity is how full the SD card or SSD is, in % |
| **Restart** | Switch | Restarts the Pi, and turns itself off again. Off until you switch it on in the settings; see [Restarting a Pi](#restarting-a-pi). |

HomeKit has no service for a load or a fill level, so a fan and a humidity
sensor stand in. Tapping a fan changes nothing; it goes back.

### The alarm

| Reason | Goes off | Is over |
| --- | --- | --- |
| **Fan stopped** | It is driven, but reports 0 turns for 30 s | Once it turns |
| **Too hot** | 80 °C or more, or the CPU slowed down by heat, for 30 s | 5 °C below the limit |
| **Low voltage** | At once | After 5 minutes without |
| **Storage nearly full** | 90 % or more | 2 % below the limit |
| **Does not answer** | Another Pi is silent for 3 minutes | Once it answers |

The reason is in the log and on the dashboard. The limits are in the settings,
and each reason can be switched off there. Switch **Fan stopped** off for a fan
that has no speed signal: it always reports 0 turns.

The Pi Homebridge runs on cannot report that it is off or has crashed. For
that, watch it from another machine.

## Dashboard

A web page with everything each Pi reads, without logging in to Homebridge. It
opens in the **Home** look, after Apple's Home app; the button at the top right
switches to **light** and **dark**. It updates itself every five seconds and changes
nothing, unless you switch on the [Restart buttons](#restarting-a-pi).

Tick **Dashboard** under *General* in the settings, save, and restart the child
bridge. The link appears under the switch: `http://<your Homebridge machine>:8585/`. Do not
forward the port to the internet.

## Restarting a Pi

A Pi can be restarted from a button on the dashboard, from a switch in the Home
app, or both. Both are off at first. Switch on, in the settings:

- **Restart buttons** under *General*, for the dashboard. A button needs a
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

## Requirements

- **Homebridge 2** and **Node.js 22.18, 24 or 26**, on a Raspberry Pi or any
  other machine
- Raspberry Pi OS or another Linux on each Pi. Tested on a Raspberry Pi 5 with
  Raspberry Pi OS 12. Without `vcgencmd`, as in a container, the slowing down
  by heat is not seen; the rest works.
- For another Pi, SSH switched on there: `sudo raspi-config` → *Interface
  Options* → *SSH*

## Settings

Without any, the plugin shows the Pi Homebridge runs on. **+ Add** adds another
one, read over SSH.

<p align="center">
  <img src="docs/settings.png" alt="The settings of one Raspberry Pi: name and host, the accessories, the alarm limits, and General with the dashboard" width="600">
</p>

| For each Pi, in `pis` | Default | |
| --- | --- | --- |
| `name` | `Raspberry Pi` | On the dashboard, and in HomeKit when it is first added |
| `host` | none | Its address. Left out, it is the machine Homebridge runs on, which needs no login. |
| `port` | `22` | Its SSH port |
| `username` | none | Who logs in there |
| `password` | none | Kept in the Homebridge config |
| `privateKey` | none | The path of a key on the Homebridge machine, without a passphrase, in place of a password |
| `hostKey` | the first seen | See below |
| `sensors` | all on | `temperature`, `alarm`, `fan`, `cpu`, `memory`, `storage`; and `restart`, which is off |
| `alarms` | all on | `fan`, `heat`, `power`, `storage`, `offline` |
| `maxTemperature` | `80` | Too hot from, in °C |
| `maxStorage` | `90` | Nearly full from, in % |

| For all | Default | |
| --- | --- | --- |
| `pollSeconds` | `15` | How often each Pi is read, at least 5 |
| `dashboard` | `false` | The dashboard |
| `dashboardPort` | `8585` | Its port |
| `dashboardRestart` | `false` | Its Restart buttons |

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

## More monitors

- [**Appliance Monitor**](https://github.com/rummeyer/homebridge-appliance-monitor)
  — a washing machine, dryer or coffee machine on a smart plug
- [**Connection Monitor**](https://github.com/rummeyer/homebridge-connection-monitor)
  — whether the router, the internet or a phone answers, and how fast
- [**Synology Monitor**](https://github.com/rummeyer/homebridge-synology-monitor)
  — a Synology NAS: power, temperature, storage health and updates

## Licence

MIT. Raspberry Pi is a trademark of Raspberry Pi Ltd; this plugin is not made
by or affiliated with it.
