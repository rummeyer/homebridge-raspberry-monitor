/**
 * The settings form is shipped as data and never type-checked: its
 * defaults and limits have to match what the code falls back to.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { DEFAULT_ALARMS, DEFAULT_SENSORS, DEFAULTS, MIN_POLL_SECONDS } from '../src/config.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from '../src/settings.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const schema = JSON.parse(read('config.schema.json'));
const properties = schema.schema.properties;
const pi = properties.pis.items.properties;

test('the schema belongs to this platform, the package to this plugin', () => {
  assert.equal(schema.pluginAlias, PLATFORM_NAME);
  assert.equal(schema.pluginType, 'platform');
  assert.equal(JSON.parse(read('package.json')).name, PLUGIN_NAME);
});

test('every accessory and alarm has a switch, with the default the code uses', () => {
  for (const [group, defaults] of [['sensors', DEFAULT_SENSORS], ['alarms', DEFAULT_ALARMS]] as const) {
    const fields = pi[group].properties;
    assert.deepEqual(Object.fromEntries(Object.entries(fields).map(([key, field]: [string, any]) => [key, field.default])), defaults);
  }
});

test('placeholders match the code', () => {
  for (const [key, value] of Object.entries(DEFAULTS)) {
    assert.equal((pi[key] ?? properties[key]).placeholder, String(value), key);
  }
  assert.match(properties.pollSeconds.description, new RegExp(`at least ${MIN_POLL_SECONDS}`));
});

test('every field is in the layout, and the password is hidden', () => {
  const layout = JSON.stringify(schema.layout);
  const names = (fields: Record<string, any>, prefix = ''): string[] =>
    Object.entries(fields).flatMap(([key, field]) => (field.properties ? names(field.properties, `${prefix}${key}.`) : [prefix + key]));
  for (const name of [...names(properties), ...names(pi, 'pis[].')]) {
    assert.ok(layout.includes(`"${name}"`), name);
  }
  assert.ok(layout.includes('{"key":"pis[].password","type":"password"}'));
});

test("the settings page is its own form, and its defaults and switches are the plugin's", () => {
  assert.equal(schema.customUi, true);
  assert.match(read('homebridge-ui/public/index.html'), /RaspberrySettings\.mount\(/);
  const window: Record<string, any> = {};
  runInNewContext(read('homebridge-ui/public/settings.js'), { window });
  const page = window.RaspberrySettings;
  assert.deepEqual({ ...page.DEFAULTS }, DEFAULTS);
  assert.equal(page.MIN_POLL_SECONDS, MIN_POLL_SECONDS);
  const switches = (entries: Iterable<any[]>) => Object.fromEntries(Array.from(entries, ([key, , , fallback = true]) => [key, fallback]));
  assert.deepEqual(switches(page.SENSORS), DEFAULT_SENSORS);
  assert.deepEqual(switches(page.ALARMS), DEFAULT_ALARMS);
});
