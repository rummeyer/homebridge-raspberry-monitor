<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/icon.png" alt="" width="120" height="120">
</p>

<h1 align="center">homebridge-raspberry-monitor</h1>

<p align="center">
  The <b>Raspberry Pi</b> Homebridge runs on, in the Apple Home app &mdash; its temperature, fan, CPU, memory and storage, and an <b>alarm</b> when the fan stops or it gets too hot. With a dashboard of its own.
</p>

---

A Raspberry Pi whose fan has stopped goes on running, only hot and slow, and
nobody notices. This plugin does: the alarm reaches your phone as a **critical
alert** from HomeKit.

**Nothing to install on the Pi.** Everything comes from files Linux keeps
anyway, and from `vcgencmd`, which is part of Raspberry Pi OS. No password, no
daemon, no cloud.

<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-raspberry-monitor/main/docs/dashboard-home.png" alt="The dashboard in the Home look, with tiles for the alarm, temperature, fan, CPU, memory, storage and power supply" width="760">
</p>

## In the Home app

The Pi is one accessory. Every part can be switched on or off in the settings.

| Part | Shows as | What it does |
| --- | --- | --- |
| **Temperature** | Temperature sensor | The CPU temperature |
| **Alarm** | Leak sensor | Goes off when something is wrong, see below |
| **Fan** | Fan | The Pi's own fan: on while it turns, its speed how hard it is driven. Only with a fan on the Pi's fan connector. |
| **CPU** | Fan | Its speed is the CPU load, in % |
| **Memory** | Fan | Its speed is the memory in use, in % |
| **Storage** | Humidity sensor | Its humidity is how full the SD card or SSD is, in % |
| **Restart** | Switch | Restarts the Pi, and turns itself off again. Off until you switch it on in the settings; see [Restarting the Pi](#restarting-the-pi). |

HomeKit has no service for a load or a fill level, so a fan and a humidity
sensor stand in. Tapping a fan changes nothing; it goes back.

### The alarm

| Reason | Goes off | Is over |
| --- | --- | --- |
| **Fan stopped** | It is driven, but reports 0 turns for 30 s | Once it turns |
| **Too hot** | 80 °C or more, or the CPU slowed down by heat, for 30 s | 5 °C below the limit |
| **Low voltage** | At once | After 5 minutes without |
| **Storage nearly full** | 90 % or more | 2 % below the limit |

The reason is in the log and on the dashboard. The limits are in the settings,
and each reason can be switched off there. Switch **Fan stopped** off for a fan
that has no speed signal: it always reports 0 turns.

A Pi that is switched off or has crashed cannot report anything. For that,
watch it from another machine.

## Dashboard

A web page with everything the Pi reads, without logging in to Homebridge. It
opens in the **Home** look, after Apple's Home app; the button at the top right
switches to **light** and **dark**. It updates itself every five seconds and changes
nothing, unless you switch on the [Restart button](#restarting-the-pi).

Tick **Dashboard** under *General* in the settings, save, and restart the child
bridge. The link appears under the switch: `http://<your Pi>:8585/`. Do not
forward the port to the internet.

## Restarting the Pi

The plugin can restart the Pi from a button on the dashboard, from a switch in
the Home app, or both. Both are off at first, for Homebridge may not restart
the Pi by itself. Give it the right to exactly this one command, in a terminal
on the Pi:

```sh
echo 'homebridge ALL=(root) NOPASSWD: /usr/sbin/shutdown -r now' | sudo tee /etc/sudoers.d/homebridge-restart
sudo chmod 440 /etc/sudoers.d/homebridge-restart
sudo visudo -c
```

The last line checks the file and should say it is OK. `homebridge` is the user
Homebridge runs as; `ps -o user= -C homebridge` shows it if yours differs.
There is no password to enter anywhere, and nothing else is allowed by it.

Then switch on, in the settings:

- **Restart button** under *General*, for the dashboard. It needs a second press
  within four seconds, and answers only devices on the home network. The page
  has no login, so anyone on your network can press it.
- **Restart** under *Accessories*, for the Home app and Siri. Keep it out of
  scenes.

If the right is missing, the log and the dashboard say so. To take it back:
`sudo rm /etc/sudoers.d/homebridge-restart`.

## Requirements

- **Homebridge 2** and **Node.js 22.18, 24 or 26**, running on the Raspberry Pi
  itself
- Raspberry Pi OS or another Linux. Tested on a Raspberry Pi 5 with Raspberry
  Pi OS 12. Without `vcgencmd`, as in a container, the slowing down by heat is
  not seen; the rest works.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `name` | `Raspberry Pi` | On the dashboard, and in HomeKit when it is first added |
| `sensors` | all on | `temperature`, `alarm`, `fan`, `cpu`, `memory`, `storage`; and `restart`, which is off |
| `alarms` | all on | `fan`, `heat`, `power`, `storage` |
| `maxTemperature` | `80` | Too hot from, in °C |
| `maxStorage` | `90` | Nearly full from, in % |
| `pollSeconds` | `15` | How often the Pi is read, at least 5 |
| `dashboard` | `false` | The dashboard |
| `dashboardPort` | `8585` | Its port |
| `dashboardRestart` | `false` | Its Restart button |

```json
{
  "platform": "RaspberryMonitor",
  "name": "Raspberry Pi",
  "dashboard": true
}
```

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
