/**
 * The settings page's form, as Synology Monitor's: one Raspberry Pi at a
 * time, picked from a list, and below it the General settings with the link
 * to the dashboard under its switch. The login shows only for a Pi with a
 * host, and what is rarely needed is folded up.
 *
 * Drawn here from the config as Homebridge has it, rather than with
 * Homebridge's generated form, which is kept hidden. Changes go to Homebridge
 * as they are made (`updatePluginConfig`) and are saved with the Save button
 * of the settings window. Only what differs from the default is written, so
 * the config stays as short as a hand-written one.
 */
(function (root) {
  'use strict';

  const PLATFORM = 'RaspberryMonitor';
  /** As DEFAULTS, DEFAULT_SENSORS and DEFAULT_ALARMS in src/config.ts; a test keeps them the same. */
  const DEFAULTS = { name: 'Raspberry Pi', port: 22, maxTemperature: 80, maxStorage: 90, pollSeconds: 15, dashboardPort: 8585 };
  const MIN_POLL_SECONDS = 5;
  const README = 'https://github.com/rummeyer/homebridge-raspberry-monitor#restarting-a-pi';
  const README_SCRIPTS = 'https://github.com/rummeyer/homebridge-raspberry-monitor#scripts';
  const SENSORS = [
    ['temperature', 'Temperature', 'The CPU temperature'],
    ['alarm', 'Alarm', 'A leak sensor for when something is wrong'],
    ['fan', 'Fan', 'Its own fan, if it has one'],
    ['cpu', 'CPU', 'A fan whose speed is the CPU load'],
    ['memory', 'Memory', 'A fan whose speed is the memory in use'],
    ['storage', 'Storage', 'A humidity sensor: how full it is'],
    ['restart', 'Restart', 'A switch that restarts the Pi', false],
    ['updates', 'Updates', 'A sensor: are updates waiting? Looks hourly, installs nothing', false],
  ];
  const ALARMS = [
    ['fan', 'The fan stops'],
    ['heat', 'It gets too hot'],
    ['power', 'The power supply is too weak'],
    ['storage', 'The storage is nearly full'],
    ['offline', 'It does not answer (over SSH)'],
    ['script', 'A script fails'],
  ];
  /** What only a Pi with a host has. */
  const LOGIN = ['port', 'username', 'password', 'privateKey', 'hostKey'];

  const css = `
  .rm-bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-bottom: 1rem; }
  .rm-bar select { width: 14rem; max-width: 100%; }
  .rm-section { margin-bottom: 1.25rem; }
  .rm-section > h6 { font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; opacity: .65; margin-bottom: .5rem; }
  .rm-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: .75rem 1rem; }
  .rm-checks { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: .35rem 1rem; }
  .rm-script { display: grid; grid-template-columns: auto minmax(7rem, 1fr) minmax(12rem, 2.4fr) auto auto; gap: .5rem .75rem; align-items: center; margin-bottom: .5rem; }
  @media (max-width: 36rem) { .rm-script { grid-template-columns: auto 1fr auto; } .rm-command { grid-column: 2 / -1; } .rm-sudo { grid-column: 2; } }
  .rm-script .form-check { margin-bottom: 0; }
  .rm-off input[type=text] { opacity: .5; }
  .rm-help { font-size: .78rem; opacity: .65; margin-top: .2rem; }
  .rm-error { font-size: .78rem; color: #d64545; margin-top: .2rem; }
  .rm-more input::placeholder, .rm-section input::placeholder { font-style: italic; opacity: .45; }
  details.rm-more > summary { cursor: pointer; font-size: .85rem; opacity: .8; margin-bottom: .75rem; }
  `;

  /** A tiny element builder: el('div', { class: 'x' }, child, 'text'). */
  function el(tag, attributes = {}, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value === undefined || value === null || value === false) {
        continue;
      }
      if (key.startsWith('on')) {
        element.addEventListener(key.slice(2), value);
      } else if (key === 'class') {
        element.className = value;
      } else if (value === true) {
        element.setAttribute(key, '');
      } else {
        element.setAttribute(key, String(value));
      }
    }
    for (const child of children.flat()) {
      if (child !== undefined && child !== null && child !== false) {
        element.append(child instanceof Node ? child : document.createTextNode(String(child)));
      }
    }
    return element;
  }

  /** Sets a key, or removes it when the value is the default or empty. */
  function setOrDrop(object, key, value, fallback) {
    if (value === undefined || value === null || value === '' || value === fallback) {
      delete object[key];
    } else {
      object[key] = value;
    }
  }

  /** A whole number from a field, or undefined for an empty one or anything else. */
  const wholeOrUndefined = (text) => {
    const trimmed = String(text).trim();
    const value = Number(trimmed);
    return trimmed !== '' && Number.isInteger(value) ? value : undefined;
  };

  /**
   * Makes `button` ask "SURE?" on the first click and run `onSure` on a second
   * one within five seconds — on the button rather than with confirm(), which
   * the settings window's frame may not be allowed to show.
   */
  function askTwice(button, onSure) {
    const label = button.textContent;
    let armed = null;
    button.addEventListener('click', () => {
      if (!armed) {
        button.textContent = 'SURE?';
        button.classList.replace('btn-outline-danger', 'btn-danger');
        armed = setTimeout(() => {
          armed = null;
          button.textContent = label;
          button.classList.replace('btn-danger', 'btn-outline-danger');
        }, 5000);
        return;
      }
      clearTimeout(armed);
      armed = null;
      onSure();
    });
    return button;
  }

  /** Mounts the form in `container`; `address` is this machine's, for the dashboard link. */
  async function mount(container, { homebridge, address }) {
    const configs = await homebridge.getPluginConfig();
    if (!configs.length) {
      configs.push({ platform: PLATFORM, name: 'Raspberry Monitor' });
    }
    const config = configs[0];
    // Without a list the plugin shows the Pi it runs on, so the page does too.
    config.pis = Array.isArray(config.pis) ? config.pis.filter((pi) => pi && typeof pi === 'object') : [{ name: DEFAULTS.name }];
    let selected = config.pis.length ? 0 : -1;
    let pending;

    /** Hands the config to Homebridge, a moment after the last change. */
    function changed() {
      clearTimeout(pending);
      pending = setTimeout(() => {
        pending = undefined;
        void homebridge.updatePluginConfig(configs);
      }, 250);
    }

    /** Sets or drops a key as setOrDrop does, and hands the change on. */
    function put(object, key, value, fallback) {
      setOrDrop(object, key, value, fallback);
      changed();
    }

    // ---- Building blocks ----------------------------------------------------

    function field(label, input, help, error) {
      return el('div', {}, el('label', { class: 'form-label mb-1' }, label), input,
        help ? el('div', { class: 'rm-help' }, help) : null,
        el('div', { class: 'rm-error', hidden: !error }, error ?? ''));
    }

    /** Shows `error` under the field of `input`, or hides it when there is none. */
    function showError(input, error) {
      const line = input.parentElement.querySelector('.rm-error');
      line.textContent = error;
      line.hidden = !error;
    }

    function text(value, placeholder, onInput, type = 'text') {
      return el('input', {
        class: 'form-control form-control-sm', type, value: value ?? '', placeholder,
        autocomplete: type === 'password' ? 'new-password' : 'off', oninput: (e) => onInput(e.target.value, e.target),
      });
    }

    function number(value, placeholder, onInput) {
      return el('input', {
        class: 'form-control form-control-sm', type: 'number', min: 0, step: 1, inputmode: 'numeric',
        value: value ?? '', placeholder, oninput: (e) => onInput(e.target.value, e.target),
      });
    }

    function check(id, label, checked, onChange) {
      return el('div', { class: 'form-check' },
        el('input', { class: 'form-check-input', type: 'checkbox', id, checked, onchange: (e) => onChange(e.target.checked) }),
        el('label', { class: 'form-check-label', for: id }, label));
    }

    /** A checkbox with a line of help under it, and anything more after that. */
    function checkField(id, label, checked, onChange, help, ...more) {
      return el('div', {}, check(id, label, checked, onChange), help ? el('div', { class: 'rm-help' }, help) : null, ...more);
    }

    /** Checkboxes for the switches in `object[group]`, on unless switched off or their entry says `false`. */
    function checks(object, group, entries) {
      const given = object[group] && typeof object[group] === 'object' ? object[group] : {};
      return el('div', { class: 'rm-checks' }, entries.map(([key, label, help, fallback = true]) => checkField(`rm-${group}-${key}`, label, given[key] ?? fallback, (on) => {
        object[group] = { ...(object[group] ?? {}) };
        setOrDrop(object[group], key, on, fallback);
        if (!Object.keys(object[group]).length) {
          delete object[group];
        }
        changed();
      }, help)));
    }

    /** A field for a whole number from `min` to `max`, saying so when it is not. */
    function limit(object, label, key, min, max, help) {
      const error = (value) => (value !== undefined && (value < min || value > max) ? `From ${min} to ${max}.` : '');
      return field(label, number(object[key], String(DEFAULTS[key]), (text, input) => {
        const value = wholeOrUndefined(text);
        showError(input, error(value));
        put(object, key, value, DEFAULTS[key]);
      }), help, error(object[key]));
    }

    function uniqueName(base) {
      const names = new Set(config.pis.map((pi) => pi.name));
      let name = base;
      for (let n = 2; names.has(name); n++) {
        name = `${base} ${n}`;
      }
      return name;
    }

    // ---- The page -----------------------------------------------------------

    function render() {
      container.replaceChildren(bar(), selected >= 0 ? piForm(config.pis[selected]) : empty(), general());
    }

    function bar() {
      const list = el('select', {
        class: 'form-select', 'aria-label': 'Raspberry Pi',
        onchange: (e) => { selected = Number(e.target.value); render(); },
      }, config.pis.map((pi, index) => el('option', { value: index, selected: index === selected }, pi.name || DEFAULTS.name)));
      const add = el('button', {
        type: 'button', class: 'btn btn-primary',
        onclick: () => {
          config.pis.push({ name: uniqueName(DEFAULTS.name) });
          selected = config.pis.length - 1;
          changed();
          render();
          container.querySelector('#rm-host')?.focus();
        },
      }, '+ Add');
      const remove = askTwice(el('button', {
        type: 'button', class: 'btn btn-outline-danger', disabled: selected < 0,
        title: selected < 0 ? '' : `Delete ${config.pis[selected].name || DEFAULTS.name}`,
      }, 'Delete'), () => {
        config.pis.splice(selected, 1);
        selected = config.pis.length ? 0 : -1;
        changed();
        render();
      });
      return el('div', { class: 'rm-bar' }, config.pis.length ? list : null, add, remove);
    }

    function empty() {
      return el('p', { class: 'text-muted' }, 'No Raspberry Pi yet. Add the one Homebridge runs on, or another over SSH.');
    }

    function piForm(pi) {
      const others = config.pis.filter((other) => other !== pi);
      const hostError = () => {
        if (others.some((other) => (other.host ?? '') === (pi.host ?? ''))) {
          return pi.host ? 'Another entry has this host.' : 'This machine is in the list already: enter the address of another.';
        }
        return '';
      };
      const userError = () => (pi.host && !pi.username ? 'A username is needed.' : '');
      const passwordError = () => (pi.host && !pi.password && !pi.privateKey ? 'A password is needed, or a private key under Advanced.' : '');
      const keep = (key, value) => put(pi, key, value || undefined, undefined);

      const name = text(pi.name, DEFAULTS.name, (value) => {
        keep('name', value.trim());
        const option = container.querySelector(`.rm-bar option[value="${selected}"]`);
        if (option) {
          option.textContent = value || DEFAULTS.name;
        }
      });
      const username = text(pi.username, 'pi', (value) => {
        keep('username', value.trim());
        showError(username, userError());
      });
      const password = text(pi.password, '', (value) => {
        keep('password', value);
        showError(password, passwordError());
      }, 'password');
      const connection = el('details', { class: 'rm-more mt-3', open: Boolean(pi.port || pi.privateKey || pi.hostKey) },
        el('summary', {}, 'Advanced'),
        el('div', { class: 'rm-grid' },
        limit(pi, 'Port', 'port', 1, 65535),
        field('Private key', text(pi.privateKey, '/path/to/key', (value) => {
          keep('privateKey', value.trim());
          showError(password, passwordError());
        }), 'Its path on the Homebridge machine, in place of a password.'),
        field('Host key', text(pi.hostKey, 'SHA256:…', (value) => keep('hostKey', value.trim())), 'Only when the log asks for it.')));

      const login = el('div', { class: 'rm-section', hidden: !pi.host },
        el('h6', {}, 'SSH login'),
        el('div', { class: 'rm-grid' },
          field('Username', username, 'A user that may log in there.', userError()),
          field('Password', password, '', passwordError())),
        connection);

      /** The login as it was when the host was emptied, to have it back once there is one again. */
      let aside = {};
      const host = text(pi.host, 'This machine', (value) => {
        keep('host', value.trim());
        if (pi.host) {
          Object.assign(pi, aside);
          aside = {};
        } else {
          for (const key of LOGIN.filter((key) => key in pi)) {
            aside[key] = pi[key];
            delete pi[key];
          }
        }
        login.hidden = !pi.host;
        showError(host, hostError());
        showError(username, userError());
        showError(password, passwordError());
      });
      host.id = 'rm-host';

      return el('div', {},
        el('div', { class: 'rm-section' },
          el('div', { class: 'rm-grid' },
            field('Name', name, 'In HomeKit and on the dashboard.'),
            field('Host', host, 'Empty for the machine Homebridge runs on.', hostError()))),
        login,
        el('div', { class: 'rm-section' }, el('h6', {}, 'Accessories'), checks(pi, 'sensors', SENSORS)),
        el('div', { class: 'rm-section' },
          el('h6', {}, 'Alarm'),
          el('div', { class: 'rm-grid' },
            limit(pi, 'Too hot from (°C)', 'maxTemperature', 40, 110),
            limit(pi, 'Storage nearly full from (%)', 'maxStorage', 10, 100)),
          el('details', { class: 'rm-more mt-3', open: Boolean(pi.alarms) },
            el('summary', {}, 'Alarm triggers'),
            checks(pi, 'alarms', ALARMS))),
        scripts(pi));

    }

    /** The Pi's scripts, a line each; one without a name or a command does nothing yet. */
    function scripts(pi) {
      const list = Array.isArray(pi.scripts) ? pi.scripts : [];
      const keep = () => {
        if (list.length) {
          pi.scripts = list;
        } else {
          delete pi.scripts;
        }
        changed();
      };
      const box = el('div', { class: 'rm-section' });
      const show = () => box.replaceChildren(...[
        el('h6', {}, 'Scripts'),
        ...list.map((script, index) => {
          const set = (key) => (value) => {
            setOrDrop(script, key, value.trim(), undefined);
            keep();
          };
          const name = text(script.name, 'Update', set('name'));
          const command = text(script.command, 'systemctl start pi-update.service', set('command'));
          name.setAttribute('aria-label', 'Name');
          command.setAttribute('aria-label', 'Command');
          command.classList.add('rm-command');
          const enabled = check(`rm-script-on-${index}`, '', script.enabled !== false, (on) => {
            setOrDrop(script, 'enabled', on, true);
            line.classList.toggle('rm-off', !on);
            keep();
          });
          const tick = enabled.querySelector('input');
          tick.title = 'Off: no switch and no button, until it is on again';
          tick.setAttribute('aria-label', 'On');
          const sudo = check(`rm-script-${index}`, 'sudo', script.sudo === true, (on) => {
            setOrDrop(script, 'sudo', on, false);
            keep();
          });
          sudo.classList.add('rm-sudo');
          const line = el('div', { class: script.enabled === false ? 'rm-script rm-off' : 'rm-script' }, enabled, name, command, sudo,
            askTwice(el('button', { type: 'button', class: 'btn btn-sm btn-outline-danger' }, 'Delete'), () => {
              list.splice(index, 1);
              keep();
              show();
            }));
          return line;
        }),
        el('button', {
          type: 'button', class: 'btn btn-sm btn-primary',
          onclick: () => {
            list.push({});
            keep();
            show();
            box.querySelector('.rm-script:last-of-type input[type=text]')?.focus();
          },
        }, '+ Add script'),
        el('div', { class: 'rm-help' }, 'Each is a switch that runs a command on the Pi; untick one to take it away for a while. ', el('a', { href: README_SCRIPTS, target: '_blank', rel: 'noopener' }, 'sudo needs a right first')),
      ]);
      show();
      return box;
    }

    /** The dashboard's address while it is switched on: this machine's, or the one the Homebridge UI was opened with. */
    const dashboardLink = el('div', { class: 'rm-help' });
    function showDashboardLink() {
      const port = Number.isInteger(config.dashboardPort) && config.dashboardPort >= 1 && config.dashboardPort <= 65535
        ? config.dashboardPort
        : DEFAULTS.dashboardPort;
      const host = address || window.location.hostname;
      const url = host && `http://${host}:${port}/`;
      dashboardLink.replaceChildren(...(config.dashboard === true && url ? [el('a', { href: url, target: '_blank', rel: 'noopener' }, url)] : []));
    }

    function general() {
      showDashboardLink();
      return el('details', { class: 'rm-more rm-section mt-4', open: true },
        el('summary', {}, 'General'),
        el('div', { class: 'rm-grid' },
          checkField('rm-dashboard', 'Dashboard', config.dashboard === true, (on) => {
            put(config, 'dashboard', on, false);
            showDashboardLink();
          }, 'A page with each Pi, without login.', dashboardLink),
          field('Dashboard port', number(config.dashboardPort, String(DEFAULTS.dashboardPort), (value) => {
            put(config, 'dashboardPort', wholeOrUndefined(value), DEFAULTS.dashboardPort);
            showDashboardLink();
          }))),
        el('div', { class: 'rm-grid mt-3' },
          checkField('rm-dashboard-restart', 'Buttons on the dashboard', config.dashboardRestart === true, (on) => put(config, 'dashboardRestart', on, false),
            'Restart and your scripts, only for devices on the home network.',
            el('div', { class: 'rm-help' }, el('a', { href: README, target: '_blank', rel: 'noopener' }, 'How to allow it'))),
          limit(config, 'Read every (s)', 'pollSeconds', MIN_POLL_SECONDS, 3600)));
    }

    render();
    // A plugin set up anew has something to save without a change.
    changed();
  }

  root.RaspberrySettings = { css, mount, DEFAULTS, MIN_POLL_SECONDS, SENSORS, ALARMS };
})(window);
