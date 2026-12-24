/**
 * A browser page for the scripts the plugin ships without a build: jsdom, with
 * a clock the test turns by hand.
 */
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

import { JSDOM } from 'jsdom';

export const file = (path: string): URL => new URL(`../${path}`, import.meta.url);

export interface Page {
  window: Record<string, any>;
  document: Record<string, any>;
  /** Lets *ms* go by in the page, and what waits for them happen. */
  pass(ms: number): Promise<void>;
  /** Runs one of the plugin's scripts in the page, under its own name, so its coverage counts. */
  run(path: string): void;
}

/** Lets promises settle. */
export const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export function page(html = '<!doctype html><html><head></head><body></body></html>'): Page {
  const dom = new JSDOM(html, { url: 'http://pi.local/', runScripts: 'outside-only' });
  const window = dom.window as unknown as Record<string, any>;
  const timers = new Map<number, { at: number; every?: number; call: () => void }>();
  let now = 0;
  let id = 0;
  const add = (call: () => void, ms: number, every?: number): number => {
    timers.set(++id, { at: now + ms, every, call });
    return id;
  };
  window.setTimeout = (call: () => void, ms = 0) => add(call, ms);
  window.setInterval = (call: () => void, ms: number) => add(call, ms, ms);
  window.clearTimeout = window.clearInterval = (timer: number) => void timers.delete(timer);
  return {
    window,
    document: window.document,
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort(([, a], [, b]) => a.at - b.at)[0];
        if (!due) {
          break;
        }
        const [key, timer] = due;
        now = timer.at;
        if (timer.every) {
          timer.at += timer.every;
        } else {
          timers.delete(key);
        }
        timer.call();
        await settle();
      }
      now = end;
      await settle();
    },
    run(path) {
      new Script(readFileSync(file(path), 'utf8'), { filename: file(path).href }).runInContext(dom.getInternalVMContext());
    },
  };
}
