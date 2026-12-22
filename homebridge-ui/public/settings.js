/**
 * The settings page's form, as Synology Monitor's: what HomeKit shows, what
 * sets off the alarm, and the General settings with the link to the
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
  const DEFAULTS = { name: 'Raspberry Pi', maxTemperature: 80, maxStorage: 90, pollSeconds: 15, dashboardPort: 8585 };
  const MIN_POLL_SECONDS = 5;
  const README = 'https://www.npmjs.com/package/homebridge-raspberry-monitor#restarting-the-pi';
  const SENSORS = [
    ['temperature', 'Temperature', 'The CPU temperature'],
    ['alarm', 'Alarm', 'A leak sensor that goes off when something is wrong'],
    ['fan', 'Fan', "The Pi's own fan and its speed, if it has one"],
    ['cpu', 'CPU', 'A fan whose speed is the CPU load'],
    ['memory', 'Memory', 'A fan whose speed is the memory in use'],
    ['storage', 'Storage', 'A humidity sensor: how full the SD card or SSD is'],
    ['restart', 'Restart', 'A switch that restarts the Pi. Needs a right first, see the README', false],
  ];
  const ALARMS = [
    ['fan', 'Fan stopped', 'It should turn and does not, for 30 s'],
    ['heat', 'Too hot', 'At the limit, or slowed down by the heat, for 30 s'],
    ['power', 'Low voltage', 'The power supply is too weak'],
    ['storage', 'Storage nearly full', 'The SD card or SSD is at the limit'],
  ];

  const css = `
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

  /** Mounts the form in `container`; `address` is this machine's, for the dashboard link. */
  async function mount(container, { homebridge, address }) {
    const configs = await homebridge.getPluginConfig();
    if (!configs.length) {
      configs.push({ platform: PLATFORM, name: DEFAULTS.name });
    }
    const config = configs[0];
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

    function text(value, placeholder, onInput) {
      return el('input', {
        class: 'form-control form-control-sm', type: 'text', value: value ?? '', placeholder,
        autocomplete: 'off', oninput: (e) => onInput(e.target.value, e.target),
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

    /** Checkboxes for the switches in `config[group]`, on unless switched off or their entry says `false`. */
    function checks(group, entries) {
      const given = config[group] && typeof config[group] === 'object' ? config[group] : {};
      return el('div', { class: 'rm-checks' }, entries.map(([key, label, help, fallback = true]) => checkField(`rm-${group}-${key}`, label, given[key] ?? fallback, (on) => {
        config[group] = { ...(config[group] ?? {}) };
        setOrDrop(config[group], key, on, fallback);
        if (!Object.keys(config[group]).length) {
          delete config[group];
        }
        changed();
      }, help)));
    }

    /** A field for a whole number from `min` to `max`, saying so when it is not. */
    function limit(label, key, min, max, help) {
      const error = (value) => (value !== undefined && (value < min || value > max) ? `From ${min} to ${max}.` : '');
      return field(label, number(config[key], String(DEFAULTS[key]), (text, input) => {
        const value = wholeOrUndefined(text);
        showError(input, error(value));
        put(config, key, value, DEFAULTS[key]);
      }), help, error(config[key]));
    }

    // ---- The page -----------------------------------------------------------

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

    showDashboardLink();
    container.replaceChildren(
      el('div', { class: 'rm-section' },
        el('div', { class: 'rm-grid' },
          field('Name', text(config.name, DEFAULTS.name, (value) => put(config, 'name', value.trim() || undefined, undefined)),
            'On the dashboard, and in HomeKit when it is first added.'))),
      el('div', { class: 'rm-section' }, el('h6', {}, 'Accessories'), checks('sensors', SENSORS)),
      el('div', { class: 'rm-section' },
        el('h6', {}, 'What sets off the alarm'),
        checks('alarms', ALARMS),
        el('div', { class: 'rm-grid mt-3' },
          limit('Too hot from (°C)', 'maxTemperature', 40, 110, 'The Pi slows itself down from about 80 °C.'),
          limit('Nearly full from (%)', 'maxStorage', 10, 100))),
      el('details', { class: 'rm-more rm-section mt-4', open: true },
        el('summary', {}, 'General'),
        el('div', { class: 'rm-grid' },
          checkField('rm-dashboard', 'Dashboard', config.dashboard === true, (on) => {
            put(config, 'dashboard', on, false);
            showDashboardLink();
          }, 'A page with everything the Pi reads, without login.', dashboardLink),
          field('Dashboard port', number(config.dashboardPort, String(DEFAULTS.dashboardPort), (value) => {
            put(config, 'dashboardPort', wholeOrUndefined(value), DEFAULTS.dashboardPort);
            showDashboardLink();
          })),
          checkField('rm-dashboard-restart', 'Restart button', config.dashboardRestart === true, (on) => put(config, 'dashboardRestart', on, false),
            'On the dashboard, only for devices on the home network. Homebridge needs the right to restart the Pi first.',
            el('div', { class: 'rm-help' }, el('a', { href: README, target: '_blank', rel: 'noopener' }, 'how to give it'))),
          limit('Read every (s)', 'pollSeconds', MIN_POLL_SECONDS, 3600))));
    // A plugin set up anew has something to save without a change.
    changed();
  }

  root.RaspberrySettings = { css, mount, DEFAULTS, MIN_POLL_SECONDS, SENSORS, ALARMS };
})(window);
