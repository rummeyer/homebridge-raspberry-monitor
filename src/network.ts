/**
 * Whether a request comes from the home network and was sent to it, as
 * Synology Monitor checks it before a button does anything.
 */
import { isIP } from 'node:net';

/**
 * Whether *address* is on the home network: a private, link-local or
 * loopback address. The dashboard's buttons answer
 * only those.
 */
export function isLocalAddress(address: string | undefined): boolean {
  if (!address) {
    return false;
  }
  const ip = address.startsWith('::ffff:') ? address.slice(7) : address;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  const lower = ip.toLowerCase();
  return lower === '::1' || /^f[cd][0-9a-f]{2}:/.test(lower) || /^fe[89ab][0-9a-f]:/.test(lower);
}

/** Name endings that only resolve on the home network. */
const HOME_SUFFIXES = ['.local', '.lan', '.home', '.home.arpa', '.internal', '.localdomain', '.fritz.box'];

/**
 * Whether a request's `Host` header names this machine as the home network
 * does: an IP address, `localhost`, a name without a dot, or one ending as a
 * home network's names do. A web page using DNS rebinding reaches the
 * dashboard under its own name, which none of these is.
 */
export function isLocalHost(host: string | undefined): boolean {
  if (!host) {
    return false;
  }
  const name = (host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.replace(/:\d*$/, '')).toLowerCase().replace(/\.$/, '');
  if (isIP(name)) {
    return true;
  }
  return name === 'localhost' || /^[a-z0-9-]+$/.test(name) || HOME_SUFFIXES.some((suffix) => name.endsWith(suffix));
}
