/** The settings page, used as in the Homebridge UI: what is typed and ticked, and the config that comes of it. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { readConfig } from '../src/config.ts';
import { file, page } from './page.ts';

const password = 'hunter2';
const PLATFORM = { platform: 'RaspberryMonitor', name: 'Raspberry Monitor' };

async function open(configs: object[] = [], address: string | null = '192.168.1.5') {
  const { window, document, pass, run } = page('<!doctype html><html><body><div id="rm"></div></body></html>');
  const saved: any[] = [];
  run('homebridge-ui/public/settings.js');
  const homebridge = {
    getPluginConfig: async () => structuredClone(configs),
    updatePluginConfig: async (config: object) => void saved.push(JSON.parse(JSON.stringify(config))),
  };
  const box = document.getElementById('rm');
  await window.RaspberrySettings.mount(box, { homebridge, address });

  const labelled = (text: string) => {
    const label = [...box.querySelectorAll('label')].find((each: any) => each.textContent === text);
    assert.ok(label, `no field "${text}"`);
    return label.parentElement;
  };
  const input = (text: string) => labelled(text).querySelector('input');
  return {
    box, saved, pass, input,
    labels: () => [...box.querySelectorAll('label')].map((label: any) => label.textContent),
    error: (text: string) => {
      const line = labelled(text).querySelector('.rm-error');
      return line.hidden ? '' : line.textContent;
    },
    type(text: string, value: string) {
      input(text).value = value;
      input(text).dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    tick: (text: string) => input(text).click(),
    press(text: string) {
      const button = [...box.querySelectorAll('button')].find((each: any) => each.textContent === text);
      assert.ok(button, `no button "${text}"`);
      button.click();
    },
    choose(index: number) {
      const list = box.querySelector('select');
      list.value = String(index);
      list.dispatchEvent(new window.Event('change', { bubbles: true }));
    },
    names: () => [...box.querySelectorAll('option')].map((option: any) => option.textContent),
    /** The plugin's part of the config Homebridge has after a moment. */
    async config() {
      await pass(300);
      return saved.at(-1)[0];
    },
  };
}

test('a plugin set up anew has the Pi it runs on, ready to be saved', async () => {
  const form = await open();
  assert.deepEqual(await form.config(), { ...PLATFORM, pis: [{ name: 'Raspberry Pi' }] });
  assert.equal(form.input('Temperature').checked, true);
  assert.equal(form.input('Updates').checked, false);
  assert.equal(form.box.querySelector('.rm-section[hidden] h6').textContent, 'SSH login', 'this machine needs none');
});

test('only what differs from the default is written, and goes again', async () => {
  const form = await open([{ ...PLATFORM, pis: [{ name: 'Raspberry Pi' }] }]);
  form.tick('CPU');
  form.tick('Updates');
  form.tick('It gets too hot');
  assert.deepEqual((await form.config()).pis, [{ name: 'Raspberry Pi', sensors: { cpu: false, updates: true }, alarms: { heat: false } }]);
  form.tick('CPU');
  form.tick('Updates');
  form.tick('It gets too hot');
  assert.deepEqual((await form.config()).pis, [{ name: 'Raspberry Pi' }]);
});

test('several changes at once reach Homebridge as one', async () => {
  const form = await open();
  await form.pass(300);
  const before = form.saved.length;
  form.type('Name', 'P');
  await form.pass(100);
  form.type('Name', 'Pi');
  await form.pass(300);
  assert.equal(form.saved.length, before + 1);
});

test('limits: what is out of range is said, the default and an empty field are not written', async () => {
  const form = await open([{ ...PLATFORM, pis: [{ name: 'Raspberry Pi', maxStorage: 5 }] }]);
  assert.equal(form.error('Storage nearly full from (%)'), 'From 10 to 100.', 'also what was there before');
  form.type('Storage nearly full from (%)', '95');
  form.type('Too hot from (°C)', '200');
  assert.equal(form.error('Storage nearly full from (%)'), '');
  assert.equal(form.error('Too hot from (°C)'), 'From 40 to 110.');
  form.type('Too hot from (°C)', '80');
  assert.equal(form.error('Too hot from (°C)'), '');
  assert.deepEqual((await form.config()).pis[0], { name: 'Raspberry Pi', maxStorage: 95 });
  form.type('Storage nearly full from (%)', '');
  form.type('Read every (s)', '60');
  assert.deepEqual(await form.config(), { ...PLATFORM, pis: [{ name: 'Raspberry Pi' }], pollSeconds: 60 });
});

test('another Pi: the login shows with a host, says what is missing, and is kept while the host is changed', async () => {
  const form = await open([{ ...PLATFORM, pis: [{ name: 'Attic' }] }]);
  const login = form.box.querySelector('.rm-section[hidden]');
  form.type('Host', '192.168.1.30');
  assert.equal(login.hidden, false);
  assert.equal(form.error('Username'), 'A username is needed.');
  assert.match(form.error('Password'), /A password is needed/);
  form.type('Username', ' pi ');
  form.type('Password', password);
  form.type('Port', '2222');
  assert.deepEqual([form.error('Username'), form.error('Password')], ['', '']);
  const pi = { name: 'Attic', host: '192.168.1.30', username: 'pi', password, port: 2222 };
  const config = await form.config();
  assert.deepEqual(config.pis, [pi]);
  assert.deepEqual(readConfig(config).problems, [], 'and the plugin takes it');

  form.type('Host', '');
  assert.equal(login.hidden, true);
  assert.deepEqual((await form.config()).pis, [{ name: 'Attic' }], 'no login for this machine');
  form.type('Host', '192.168.1.30');
  assert.deepEqual((await form.config()).pis, [pi]);
});

test('a private key does in place of a password', async () => {
  const form = await open([{ ...PLATFORM, pis: [{ name: 'Attic', host: 'attic.local', username: 'pi' }] }]);
  assert.match(form.error('Password'), /A password is needed/);
  form.type('Private key', '/keys/attic');
  form.type('Host key', 'SHA256:abc');
  assert.equal(form.error('Password'), '');
  assert.deepEqual((await form.config()).pis[0], { name: 'Attic', host: 'attic.local', username: 'pi', privateKey: '/keys/attic', hostKey: 'SHA256:abc' });
});

test('adding a Pi, choosing one from the list, and renaming it there', async () => {
  const form = await open();
  form.press('+ Add');
  assert.deepEqual(form.names(), ['Raspberry Pi', 'Raspberry Pi 2']);
  assert.match(form.error('Host'), /This machine is in the list already/);
  form.type('Host', 'attic.local');
  assert.equal(form.error('Host'), '');
  form.type('Name', 'Attic');
  assert.deepEqual(form.names(), ['Raspberry Pi', 'Attic']);
  form.press('+ Add');
  form.type('Host', 'attic.local');
  assert.equal(form.error('Host'), 'Another entry has this host.');
  form.choose(1);
  assert.equal(form.input('Name').value, 'Attic');
  form.type('Name', '');
  assert.deepEqual(form.names(), ['Raspberry Pi', 'Raspberry Pi', 'Raspberry Pi 2'], 'one without a name goes by the default');
});

test('deleting asks once more, for five seconds; without any Pi the page says so', async () => {
  const form = await open([{ ...PLATFORM, pis: [{ name: 'Raspberry Pi' }, { name: 'Attic', host: 'attic.local' }] }]);
  form.press('Delete');
  await form.pass(5000);
  form.press('Delete');
  assert.equal((await form.config()).pis.length, 2, 'the first press had run out');
  form.press('SURE?');
  assert.deepEqual((await form.config()).pis.map((pi: any) => pi.name), ['Attic']);
  form.press('Delete');
  form.press('SURE?');
  assert.deepEqual((await form.config()).pis, []);
  assert.match(form.box.textContent, /No Raspberry Pi yet/);
  assert.equal(form.box.querySelector('.btn-outline-danger').disabled, true);
  form.press('+ Add');
  assert.deepEqual(form.names(), ['Raspberry Pi']);
});

test('what is no Pi in the list is left out', async () => {
  const form = await open([{ ...PLATFORM, pis: [null, 'x', { name: 'Attic' }] }]);
  assert.deepEqual(form.names(), ['Attic']);
});

test('the link to the dashboard: with its switch, its port, and the address there is', async () => {
  const form = await open();
  const link = () => form.box.querySelector('a')?.getAttribute('href');
  assert.equal(link(), undefined);
  form.tick('Dashboard');
  assert.equal(link(), 'http://192.168.1.5:8585/');
  form.type('Dashboard port', '9000');
  assert.equal(link(), 'http://192.168.1.5:9000/');
  assert.deepEqual(await form.config(), { ...PLATFORM, pis: [{ name: 'Raspberry Pi' }], dashboard: true, dashboardPort: 9000 });
  form.type('Dashboard port', '70000');
  assert.equal(link(), 'http://192.168.1.5:8585/', 'as the plugin falls back');
  form.tick('Dashboard');
  assert.equal(link(), undefined);

  const unknown = await open([{ ...PLATFORM, dashboard: true }], null);
  assert.equal(unknown.box.querySelector('a').getAttribute('href'), 'http://pi.local:8585/', 'the one the page was opened with');
});

test("the checkboxes keep clear of Homebridge's styles, which come later and win", async () => {
  // Bootstrap's form-check pulls its box to the left: in 0.6.1 it was cut off at the edge.
  const form = await open();
  assert.equal(form.box.querySelector('.form-check'), null);
  const boxes = [...form.box.querySelectorAll('input[type=checkbox]')] as any[];
  assert.ok(boxes.length > 10);
  assert.ok(boxes.every((box) => box.parentElement.className === 'rm-check'));
});

test('the page mounts the form with its styles, also when the address cannot be had', async () => {
  const html = readFileSync(file('homebridge-ui/public/index.html'), 'utf8');
  const { window, document, run, pass } = page(html);
  let hidden = false;
  window.homebridge = {
    hideSchemaForm: () => (hidden = true), request: async () => Promise.reject(new Error('no backend')), getPluginConfig: async () => [], updatePluginConfig: async () => undefined,
  };
  run('homebridge-ui/public/settings.js');
  window.eval([...document.querySelectorAll('script:not([src])')].at(-1).textContent);
  await pass(300);
  assert.equal(hidden, true);
  assert.match(document.head.textContent, /\.rm-check/);
  assert.ok(document.querySelector('#rm-settings #rm-host'));
});
