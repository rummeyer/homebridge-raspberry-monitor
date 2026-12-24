import assert from 'node:assert/strict';
import { Socket } from 'node:dgram';
import { syncBuiltinESMExports } from 'node:module';
import { isIP } from 'node:net';
import os from 'node:os';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { ownAddress } from '../src/address.ts';

test("this machine's address is an IPv4 address other than loopback, or none", async () => {
  const address = await ownAddress();
  if (address !== null) {
    assert.equal(isIP(address), 4);
    assert.notEqual(address, '127.0.0.1');
    assert.notEqual(address, '0.0.0.0');
  }
});

/** A machine without a way out, with these network cards. */
function offline(t: TestContext, cards: object): void {
  t.mock.method(Socket.prototype, 'connect', function (this: Socket) {
    this.emit('error', new Error('ENETUNREACH'));
  });
  t.mock.method(os, 'networkInterfaces', () => cards);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

test('without a route: the first IPv4 address that is not loopback', async (t) => {
  offline(t, {
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    eth0: [{ address: 'fe80::1', family: 'IPv6', internal: false }, { address: '192.168.1.5', family: 'IPv4', internal: false }],
  });
  assert.equal(await ownAddress(), '192.168.1.5');
});

test('without any network: none', async (t) => {
  offline(t, { lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] });
  assert.equal(await ownAddress(), null);
});
