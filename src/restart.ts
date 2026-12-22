/**
 * Restarts the Raspberry Pi with the one command the Homebridge user is
 * given the right to, see README.md; no password is asked for or kept.
 */
import { execFile } from 'node:child_process';

/** What sudo is asked to run; the Homebridge UI restarts the Pi with the same. */
export const RESTART = ['shutdown', '-r', 'now'];

export const NOT_ALLOWED = 'Homebridge may not restart the Pi: give it the right as the README says under "Restarting the Pi"';

function sudo(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    // -n: fail rather than wait for a password nobody types
    execFile('sudo', ['-n', ...args], { timeout: 10_000 }, (error) => (error ? reject(new Error(NOT_ALLOWED)) : resolve()));
  });
}

/** Whether the right is there, without restarting. */
export const mayRestart = (): Promise<boolean> => sudo(['-l', ...RESTART]).then(() => true, () => false);

export const restartPi = (): Promise<void> => sudo(RESTART);
