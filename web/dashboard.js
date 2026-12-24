/**
 * The dashboard's script: asks the plugin what each Pi reads every few
 * seconds and draws a section per Pi with a tile per thing
 * — alarm, temperature, fan, CPU, memory, storage, power supply,
 * power draw, network, services and updates.
 *
 * Everything the plugin sends is put in as text, never as HTML.
 */
(function () {
  'use strict';

  const POLL_MS = 5000;

  const T = {
    home: 'Home', alarm: 'Alarm', fine: 'All is well', trouble: 'Needs attention', temperature: 'Temperature', normal: 'Normal', hot: 'Too hot',
    slowed: 'CPU slowed down', fan: 'Fan', stopped: 'Does not turn', resting: 'Not needed now', driven: 'Speed', noFan: 'No fan found',
    cpu: 'CPU', load: 'Load', memory: 'Memory', inUse: 'In use', of: 'of', storage: 'Storage', used: 'used', full: 'Nearly full', readOnly: 'Read-only: may be failing', swap: 'swap', draw: 'Power draw', board: 'The board, without USB',
    network: 'Network', sent: 'sent', services: 'Services', allRun: 'All are running', failed: 'failed',
    supply: 'Power supply', supplyFine: 'Voltage is stable', weak: 'Low voltage', up: 'up', unknown: '–', noReadings: 'No readings yet', lastKnown: 'Last known', offline: 'Does not answer', noPis: 'No Raspberry Pi set up yet.',
    updated: 'Updated', unreachable: 'The plugin cannot be reached.', days: 'd', hours: 'h', minutes: 'min',
    updates: 'Updates', upToDate: 'Up to date', waiting: 'To install',
  };

  const ICONS = {
    alarm: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    temperature: '<path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0z"/>',
    fan: '<circle cx="12" cy="12" r="1.8"/><path d="M12 10.2C10.5 7 11 3.5 14 3.5s3 4-.6 7"/><path d="M13.8 12c3.2-1.5 6.7-1 6.7 2s-4 3-7-.6"/><path d="M12 13.8c1.5 3.2 1 6.7-2 6.7s-3-4 .6-7"/><path d="M10.2 12c-3.2 1.5-6.7 1-6.7-2s4-3 7 .6"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    memory: '<rect x="2.5" y="7" width="19" height="10" rx="1.5"/><path d="M6 7v10M10 7v10M14 7v10M18 7v10"/>',
    storage: '<path d="M7 3h8l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M9.5 6.5v3M12.5 6.5v3M15.5 8v1.5"/>',
    updates: '<path d="M12 3.5v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4.5 17v2.5a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V17"/>',
    draw: '<path d="M9 3v5M15 3v5"/><path d="M6 8h12v3.5a6 6 0 0 1-12 0z"/><path d="M12 17.5V21"/>',
    network: '<path d="M8 20V5M8 5 4.5 8.5M8 5l3.5 3.5"/><path d="M16 4v15M16 19l-3.5-3.5M16 19l3.5-3.5"/>',
    services: '<rect x="3.5" y="4" width="17" height="6.5" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="1.5"/><path d="M7 7.2h.01M7 16.7h.01M11 7.2h6M11 16.7h6"/>',
    supply: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>',
  };

  const root = document.getElementById('pis');
  let last = null;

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

  /** Memory swapped out: "95 MB", "1.2 GB". */
  const swapped = (bytes) => (bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : `${Math.round(bytes / 2 ** 20)} MB`);
  const megabits = (bits) => (bits >= 1e7 ? String(Math.round(bits / 1e6)) : (bits / 1e6).toFixed(1));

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

  function section(pi) {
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
      tile({ iconName: 'cpu', name: T.cpu, value: r.cpu, unit: '%', state: !pi.online ? T.lastKnown : r.clock ? `${T.load} · ${(r.clock.now / 1000).toFixed(1)} GHz` : T.load, kind: stale, bar: r.cpu ?? 0 }),
      tile({
        iconName: 'memory', name: T.memory, value: r.memory, unit: '%',
        state: `${r.memoryBytes ? `${T.of} ${gibibytes(r.memoryBytes)}` : T.inUse}${r.swapBytes ? ` · ${swapped(r.swapBytes)} ${T.swap}` : ''}`, kind: stale, bar: r.memory ?? 0,
      }),
    );
    if (r.storage) {
      const { usedPercent, usedBytes, totalBytes } = r.storage;
      const bad = r.readOnly || wrong.has('storage');
      tiles.append(tile({
        iconName: 'storage', name: T.storage, value: usedPercent, unit: `% ${T.used}`,
        state: r.readOnly ? T.readOnly : bad ? T.full : `${gigabytes(usedBytes)} ${T.of} ${gigabytes(totalBytes)}`, kind: bad ? 'trouble' : stale, bar: usedPercent,
      }));
    }
    if (r.throttling) {
      const low = weak || wrong.has('power');
      tiles.append(tile({ iconName: 'supply', name: T.supply, value: low ? '!' : '✓', state: low ? T.weak : T.supplyFine, kind: low ? 'trouble' : stale }));
    }
    if (r.watts !== undefined) {
      tiles.append(tile({ iconName: 'draw', name: T.draw, value: r.watts.toFixed(1), unit: 'W', state: pi.online ? T.board : T.lastKnown, kind: stale }));
    }
    if (r.network) {
      tiles.append(tile({
        iconName: 'network', name: T.network, value: megabits(r.network.down), unit: 'Mbit/s',
        state: pi.online ? `${megabits(r.network.up)} Mbit/s ${T.sent}` : T.lastKnown, kind: stale,
      }));
    }
    if (r.failedServices) {
      const failed = r.failedServices.length;
      tiles.append(tile({
        iconName: 'services', name: T.services, value: failed || '✓', unit: failed ? T.failed : undefined,
        state: failed ? r.failedServices.join(', ') : pi.online ? T.allRun : T.lastKnown, kind: failed ? 'trouble' : stale,
      }));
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
    return box;
  }

  function draw() {
    if (!last) {
      return;
    }
    document.getElementById('version').textContent = last.version ? `Version ${last.version}` : '';
    root.replaceChildren(...(last.pis.length ? last.pis.map((pi) => section(pi)) : [el('p', 'muted', T.noPis)]));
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
