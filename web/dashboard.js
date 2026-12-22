/**
 * The dashboard's script: asks the plugin what each Pi reads every few
 * seconds and draws a section per Pi with a tile per thing
 * — alarm, temperature, fan, CPU, memory, storage, power supply and updates —
 * and the buttons for the scripts and Restart, if switched on.
 *
 * Everything the plugin sends is put in as text, never as HTML.
 */
(function () {
  'use strict';

  const POLL_MS = 5000;
  /** How long the pressed button waits for the second press that confirms it. */
  const ARM_MS = 4000;

  const T = {
    home: 'Home', alarm: 'Alarm', fine: 'All is well', trouble: 'Needs attention', temperature: 'Temperature', normal: 'Normal', hot: 'Too hot',
    slowed: 'CPU slowed down', fan: 'Fan', stopped: 'Does not turn', resting: 'Not needed now', driven: 'Speed', noFan: 'No fan found',
    cpu: 'CPU', load: 'Load', memory: 'Memory', inUse: 'In use', of: 'of', storage: 'Storage', used: 'used', full: 'Nearly full',
    supply: 'Power supply', supplyFine: 'Voltage is stable', weak: 'Low voltage', up: 'up', unknown: '–', noReadings: 'No readings yet', lastKnown: 'Last known', offline: 'Does not answer', noPis: 'No Raspberry Pi set up yet.',
    updated: 'Updated', unreachable: 'The plugin cannot be reached.', days: 'd', hours: 'h', minutes: 'min',
    restart: 'Restart', confirm: 'Really?', running: 'running …', updates: 'Updates', upToDate: 'Up to date', waiting: 'Waiting', restarting: 'Restarting. It is back in a minute or two.',
  };

  const ICONS = {
    alarm: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    temperature: '<path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0z"/>',
    fan: '<circle cx="12" cy="12" r="1.8"/><path d="M12 10.2C10.5 7 11 3.5 14 3.5s3 4-.6 7"/><path d="M13.8 12c3.2-1.5 6.7-1 6.7 2s-4 3-7-.6"/><path d="M12 13.8c1.5 3.2 1 6.7-2 6.7s-3-4 .6-7"/><path d="M10.2 12c-3.2 1.5-6.7 1-6.7-2s4-3 7 .6"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    memory: '<rect x="2.5" y="7" width="19" height="10" rx="1.5"/><path d="M6 7v10M10 7v10M14 7v10M18 7v10"/>',
    storage: '<path d="M7 3h8l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M9.5 6.5v3M12.5 6.5v3M15.5 8v1.5"/>',
    updates: '<path d="M12 3.5v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4.5 17v2.5a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V17"/>',
    supply: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>',
  };

  const root = document.getElementById('pis');
  let last = null;
  /** The button pressed once, by what it posts to, and until when a second press does it. */
  let armed = { path: '', until: 0 };
  /** What the last press of each Pi's button answered: index → { text, error }. */
  const messages = new Map();

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function icon(name) {
    const span = el('span', 'icon');
    span.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
    return span;
  }

  /** A tile: icon, name, a big value with its unit, a line of state, maybe a bar. */
  function tile({ iconName, name, value, unit, state, kind, bar }) {
    const node = el('div', `card tile ${kind || ''}`);
    const big = el('div', 'value', value === undefined ? T.unknown : String(value));
    if (unit && value !== undefined) {
      big.append(el('small', '', unit));
    }
    node.append(icon(iconName), el('div', 'name', name), big, el('div', 'state', state));
    if (bar !== undefined) {
      const track = el('div', 'bar');
      const fill = el('span');
      fill.style.width = `${Math.max(0, Math.min(100, bar))}%`;
      track.append(fill);
      node.append(track);
    }
    return node;
  }

  const gigabytes = (bytes) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : `${(bytes / 1e9).toFixed(0)} GB`);
  const gibibytes = (bytes) => `${Math.round(bytes / 2 ** 30)} GB`;

  function uptime(seconds) {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return days ? `${days} ${T.days} ${hours} ${T.hours}` : hours ? `${hours} ${T.hours} ${minutes} ${T.minutes}` : `${minutes} ${T.minutes}`;
  }

  function fanTile(fan, stopped, online) {
    const state = !fan ? T.noFan : stopped ? T.stopped : fan.rpm === 0 && fan.drive === 0 ? T.resting : `${T.driven} ${fan.drive} %`;
    return tile({
      iconName: 'fan', name: T.fan, value: fan && fan.rpm.toLocaleString('en-US'), unit: 'rpm', state,
      kind: stopped ? 'trouble' : fan && fan.rpm > 0 && online ? 'running' : 'idle', bar: fan && fan.drive,
    });
  }

  const isArmed = (path) => armed.path === path && Date.now() < armed.until;

  /** First press arms the button; a second within a few seconds posts to *path* and, if that went well, does *done*. */
  async function press(index, path, done) {
    messages.delete(index);
    if (!isArmed(path)) {
      armed = { path, until: Date.now() + ARM_MS };
      draw();
      setTimeout(draw, ARM_MS + 50);
      return;
    }
    armed = { path: '', until: 0 };
    try {
      const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const answer = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(answer.error || `HTTP ${response.status}`);
      }
      done();
    } catch (error) {
      messages.set(index, { text: error.message, error: true });
    }
    draw();
  }

  function actionButton(index, path, label, disabled, done) {
    const ready = isArmed(path);
    const button = el('button', ready ? 'armed' : '', ready ? `${label}: ${T.confirm}` : label);
    button.type = 'button';
    button.disabled = disabled;
    button.addEventListener('click', () => press(index, path, done));
    return button;
  }

  function actions(pi, index) {
    const off = pi.restarting || !pi.online;
    const row = el('div', 'actions');
    pi.scripts.forEach((script, number) => {
      const label = script.running ? `${script.name} ${T.running}` : script.name;
      row.append(actionButton(index, `pi/${index}/script/${number}`, label, off || script.running, () => {
        last.pis[index].scripts[number].running = true;
      }));
    });
    row.append(actionButton(index, `pi/${index}/restart`, T.restart, off || pi.scripts.some((script) => script.running), () => {
      last.pis[index].restarting = true;
    }));
    const message = pi.restarting ? { text: T.restarting } : messages.get(index);
    return [row, el('div', `message${message && message.error ? ' error' : ''}`, message ? message.text : '')];
  }

  function section(pi, index) {
    const box = el('section');
    const r = pi.readings;
    const wrong = new Set(pi.reasons);
    const heading = el('h2', '', pi.name);
    const stale = pi.online ? '' : 'stale';
    const about = r ? [r.model, r.system, pi.online && r.uptimeSeconds !== undefined ? `${T.up} ${uptime(r.uptimeSeconds)}` : null].filter(Boolean).join(' · ') : '';
    if (about) {
      heading.append(el('span', 'about', about));
    }
    const tiles = el('div', 'tiles');
    box.append(heading, tiles);
    if (!r) {
      tiles.append(tile({ iconName: 'temperature', name: T.temperature, state: pi.error || T.noReadings, kind: 'stale' }));
      return box;
    }
    const trouble = pi.problems.length > 0;
    const slowed = r.throttling && r.throttling.slowed;
    const weak = r.throttling && r.throttling.underVoltage;
    tiles.append(
      tile({ iconName: 'alarm', name: T.alarm, value: trouble ? '!' : '✓', state: trouble ? T.trouble : pi.online ? T.fine : T.offline, kind: trouble ? 'trouble' : stale }),
      tile({
        iconName: 'temperature', name: T.temperature, value: r.temperature === undefined ? undefined : Math.round(r.temperature), unit: '°C',
        state: slowed ? T.slowed : wrong.has('heat') ? T.hot : pi.online ? T.normal : T.lastKnown, kind: wrong.has('heat') ? 'trouble' : slowed ? 'busy' : stale,
      }),
      fanTile(r.fan, wrong.has('fan'), pi.online),
      tile({ iconName: 'cpu', name: T.cpu, value: r.cpu, unit: '%', state: pi.online ? T.load : T.lastKnown, kind: stale, bar: r.cpu ?? 0 }),
      tile({
        iconName: 'memory', name: T.memory, value: r.memory, unit: '%',
        state: r.memoryBytes ? `${T.inUse} ${T.of} ${gibibytes(r.memoryBytes)}` : T.inUse, kind: stale, bar: r.memory ?? 0,
      }),
    );
    if (r.storage) {
      const { usedPercent, usedBytes, totalBytes } = r.storage;
      tiles.append(tile({
        iconName: 'storage', name: T.storage, value: usedPercent, unit: `% ${T.used}`,
        state: wrong.has('storage') ? T.full : `${gigabytes(usedBytes)} ${T.of} ${gigabytes(totalBytes)}`, kind: wrong.has('storage') ? 'trouble' : stale, bar: usedPercent,
      }));
    }
    if (r.throttling) {
      const low = weak || wrong.has('power');
      tiles.append(tile({ iconName: 'supply', name: T.supply, value: low ? '!' : '✓', state: low ? T.weak : T.supplyFine, kind: low ? 'trouble' : stale }));
    }
    if (pi.updates !== undefined) {
      tiles.append(tile({ iconName: 'updates', name: T.updates, value: pi.updates || '✓', state: pi.updates ? T.waiting : T.upToDate, kind: stale }));
    }
    if (trouble) {
      const list = el('ul', 'card problems');
      for (const problem of pi.problems) {
        list.append(el('li', '', problem));
      }
      box.append(list);
    }
    if (last.restart) {
      box.append(...actions(pi, index));
    }
    return box;
  }

  function draw() {
    if (!last) {
      return;
    }
    document.getElementById('version').textContent = last.version ? `Version ${last.version}` : '';
    root.replaceChildren(...(last.pis.length ? last.pis.map(section) : [el('p', 'muted', T.noPis)]));
  }

  async function refresh() {
    const updated = document.getElementById('updated');
    try {
      const response = await fetch('state', { cache: 'no-store' });
      last = await response.json();
      updated.textContent = `${T.updated} ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    } catch {
      updated.textContent = T.unreachable;
    }
    draw();
  }

  document.querySelector('[data-text="home"]').textContent = T.home;
  refresh();
  setInterval(refresh, POLL_MS);
})();
