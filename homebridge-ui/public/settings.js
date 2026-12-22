/**
 * The settings page's form, as Synology Monitor's: one Raspberry Pi at a
 * time, picked from a list — where it is, what HomeKit shows, what sets off
 * its alarm — and below it the General settings with the link to the
 * dashboard under its switch.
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
  const README = 'https://www.npmjs.com/package/homebridge-raspberry-monitor#restarting-a-pi';
  const SENSORS = [
    ['temperature', 'Temperature', 'The CPU temperature'],
    ['alarm', 'Alarm', 'A leak sensor that goes off when something is wrong'],
    ['fan', 'Fan', "The Pi's own fan and its speed, if it has one"],
    ['cpu', 'CPU', 'A fan whose speed is the CPU load'],
    ['memory', 'Memory', 'A fan whose speed is the memory in use'],
    ['storage', 'Storage', 'A humidity sensor: how full the SD card or SSD is'],
    ['restart', 'Restart', 'A switch that restarts the Pi. This machine has to allow it first', false],
  ];
  const ALARMS = [
    ['fan', 'Fan stopped', 'It should turn and does not, for 30 s'],
    ['heat', 'Too hot', 'At the limit, or slowed down by the heat, for 30 s'],
    ['power', 'Low voltage', 'The power supply is too weak'],
    ['storage', 'Storage nearly full', 'The SD card or SSD is at the limit'],
    ['offline', 'Does not answer', 'Another Pi is silent for 3 minutes'],
  ];

  const css = `
  .rm-bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-bottom: 1rem; }
  .rm-bar select { width: 14rem; max-width: 100%; }
  .rm-section { margin-bottom: 1.25rem; }
  .rm-section > h6 { font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; opacity: .65; margin-bottom: .5rem; }
  .rm-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: .75rem 1rem; }
  .rm-checks { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: .35rem 1rem; }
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
    /** The Pis set to be reached over SSH whose host is not typed in yet. */
    const remote = new Set(config.pis.filter((pi) => pi.host));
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
      return el('div', {}, check(id, label, checked, onChange), el('div', { class: 'rm-help' }, help), ...more);
    }

    function choice(value, options, onChange) {
      return el('select', { class: 'form-select form-select-sm', onchange: (e) => onChange(e.target.value) },
        options.map(([key, label]) => el('option', { value: key, selected: key === value }, label)));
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
          const pi = { name: uniqueName(DEFAULTS.name) };
          // There is only one machine Homebridge runs on.
          if (config.pis.some((other) => !remote.has(other))) {
            remote.add(pi);
          }
          config.pis.push(pi);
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
      const isRemote = remote.has(pi);
      const others = config.pis.filter((other) => other !== pi);
      const name = text(pi.name, DEFAULTS.name, (value) => {
        setOrDrop(pi, 'name', value.trim() || undefined, undefined);
        const option = container.querySelector(`.rm-bar option[value="${selected}"]`);
        if (option) {
          option.textContent = value || DEFAULTS.name;
        }
        changed();
      });
      const where = choice(isRemote ? 'ssh' : 'this', [['this', 'This machine'], ['ssh', 'Another, over SSH']], (value) => {
        if (value === 'ssh') {
          remote.add(pi);
        } else {
          remote.delete(pi);
          for (const key of ['host', 'port', 'username', 'password', 'privateKey', 'hostKey']) {
            delete pi[key];
          }
        }
        changed();
        render();
      });
      const twice = !isRemote && others.some((other) => !remote.has(other)) ? 'Another entry is this machine already.' : '';
      return el('div', {},
        el('div', { class: 'rm-section' },
          el('div', { class: 'rm-grid' },
            field('Name', name, 'On the dashboard, and in HomeKit when it is first added.'),
            field('Where', where, 'The machine Homebridge runs on needs no login.', twice))),
        isRemote ? login(pi) : null,
        el('div', { class: 'rm-section' }, el('h6', {}, 'Accessories'), checks(pi, 'sensors', SENSORS)),
        el('div', { class: 'rm-section' },
          el('h6', {}, 'What sets off the alarm'),
          checks(pi, 'alarms', isRemote ? ALARMS : ALARMS.filter(([key]) => key !== 'offline')),
          el('div', { class: 'rm-grid mt-3' },
            limit(pi, 'Too hot from (°C)', 'maxTemperature', 40, 110, 'The Pi slows itself down from about 80 °C.'),
            limit(pi, 'Nearly full from (%)', 'maxStorage', 10, 100))));
    }

    /** Where another Pi is and how to log in there. */
    function login(pi) {
      const needed = (value, what) => (String(value ?? '').trim() ? '' : `${what} is needed.`);
      const secretError = () => (pi.password || pi.privateKey ? '' : 'A password or a private key is needed.');
      const keep = (key, value) => {
        setOrDrop(pi, key, value || undefined, undefined);
        changed();
      };
      const host = text(pi.host, '192.168.1.30', (value, input) => {
        keep('host', value.trim());
        showError(input, needed(value, 'Its address'));
      });
      host.id = 'rm-host';
      const username = text(pi.username, 'pi', (value, input) => {
        keep('username', value.trim());
        showError(input, needed(value, 'A username'));
      });
      const password = text(pi.password, '', (value) => {
        keep('password', value);
        showError(password, secretError());
      }, 'password');
      return el('div', { class: 'rm-section' },
        el('h6', {}, 'SSH'),
        el('div', { class: 'rm-grid' },
          field('Host', host, 'Its IP address or name on the home network.', needed(pi.host, 'Its address')),
          limit(pi, 'Port', 'port', 1, 65535),
          field('Username', username, 'Any user that may log in; nothing is changed there.', needed(pi.username, 'A username')),
          field('Password', password, 'Kept in the Homebridge config. A private key avoids that.', secretError()),
          field('Private key', text(pi.privateKey, '/var/lib/homebridge/.ssh/id_ed25519', (value) => {
            keep('privateKey', value.trim());
            showError(password, secretError());
          }), 'Its path on the Homebridge machine, without a passphrase.'),
          field('Host key', text(pi.hostKey, 'SHA256:…', (value) => keep('hostKey', value.trim())),
            'Remembered by itself. Only after setting the Pi up anew: the one the log shows.')));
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
          }, 'A page with everything each Pi reads, without login.', dashboardLink),
          field('Dashboard port', number(config.dashboardPort, String(DEFAULTS.dashboardPort), (value) => {
            put(config, 'dashboardPort', wholeOrUndefined(value), DEFAULTS.dashboardPort);
            showDashboardLink();
          }))),
        el('div', { class: 'rm-grid mt-3' },
          checkField('rm-dashboard-restart', 'Restart buttons', config.dashboardRestart === true, (on) => put(config, 'dashboardRestart', on, false),
            'On the dashboard, only for devices on the home network. This machine has to allow it first.',
            el('div', { class: 'rm-help' }, el('a', { href: README, target: '_blank', rel: 'noopener' }, 'How to allow it'))),
          limit(config, 'Read every (s)', 'pollSeconds', MIN_POLL_SECONDS, 3600)));
    }

    render();
    // A plugin set up anew has something to save without a change.
    changed();
  }

  root.RaspberrySettings = { css, mount, DEFAULTS, MIN_POLL_SECONDS, SENSORS, ALARMS };
})(window);
