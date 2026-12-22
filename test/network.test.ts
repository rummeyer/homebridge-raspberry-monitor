import assert from 'node:assert/strict';
import test from 'node:test';

import { isLocalAddress, isLocalHost } from '../src/network.ts';

test('only the home network may press the buttons, as with nas-control', () => {
  for (const address of ['10.1.2.3', '192.168.178.20', '172.16.0.1', '172.31.255.255', '127.0.0.1', '169.254.1.2', '::1', '::ffff:10.1.2.3', 'fd12:3456::1', 'fe80::1']) {
    assert.equal(isLocalAddress(address), true, address);
  }
  for (const address of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2001:4860::8888', '::ffff:8.8.8.8', '', undefined]) {
    assert.equal(isLocalAddress(address), false, String(address));
  }
});

test('the buttons answer the machine by its address or home network name, not a web page by DNS rebinding', () => {
  for (const host of ['10.1.2.3:8583', '10.1.2.3', '[fe80::1]:8583', '[::1]', 'localhost:8583', 'raspberrypi:8583', 'pi.local:8583', 'nas.fritz.box', 'homebridge.home.arpa:8583', 'PI.LAN.']) {
    assert.equal(isLocalHost(host), true, host);
  }
  for (const host of ['evil.example.com:8583', 'rebind.network', 'local.example.com', 'fritz.box.example.com', '', undefined]) {
    assert.equal(isLocalHost(host), false, String(host));
  }
});
