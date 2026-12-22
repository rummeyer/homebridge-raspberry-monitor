/**
 * A page for a browser on the home network with what each Pi reads. Served by
 * the plugin itself, without the Homebridge login.
 *
 * The buttons for Restart and the scripts, if switched on, are the only thing that changes
 * anything. They answer only POSTs from a private, link-local or loopback
 * address, sent to the address or a home network name of this machine, so
 * not to a web page's own name pointed here by DNS rebinding. They also want
 * JSON: a form on another website can only send that after a CORS preflight,
 * which this server never answers.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

import type { PiMonitor, PiSnapshot } from './monitor.ts';
import { isLocalAddress, isLocalHost } from './network.ts';

const read = (path: string): Buffer => readFileSync(new URL(`../${path}`, import.meta.url));

/** The version of the plugin running, read when it starts. */
const VERSION = String((JSON.parse(read('package.json').toString('utf8')) as { version?: unknown }).version ?? '');

const FILES: Record<string, { type: string; path: string }> = {
  '/': { type: 'text/html; charset=utf-8', path: 'web/index.html' },
  '/dashboard.js': { type: 'text/javascript; charset=utf-8', path: 'web/dashboard.js' },
  '/theme.js': { type: 'text/javascript; charset=utf-8', path: 'web/theme.js' },
  '/icon.png': { type: 'image/png', path: 'web/icon.png' },
  '/home.svg': { type: 'image/svg+xml', path: 'web/home.svg' },
};

const HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
};

/** What the page is sent. */
export interface DashboardState {
  version: string;
  /** Whether there are buttons, for Restart and the scripts. */
  restart: boolean;
  pis: PiSnapshot[];
}

type Shown = Pick<PiMonitor, 'config' | 'snapshot' | 'restart' | 'runScript'>;

export class Dashboard {
  readonly #monitors: Shown[];
  readonly #restart: boolean;
  readonly #server: Server;

  constructor(monitors: Shown[], restart = false) {
    this.#monitors = monitors;
    this.#restart = restart;
    this.#server = createServer((request, response) => {
      this.#handle(request, response).catch(() => send(response, 500, 'text/plain; charset=utf-8', 'Something went wrong'));
    });
  }

  /** Starts listening on every interface; fails if the port is taken. */
  listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(port, () => {
        this.#server.off('error', reject);
        resolve();
      });
    });
  }

  get port(): number | undefined {
    const address = this.#server.address();
    return typeof address === 'object' && address ? address.port : undefined;
  }

  close(): void {
    this.#server.close();
    this.#server.closeAllConnections();
  }

  state(): DashboardState {
    return { version: VERSION, restart: this.#restart, pis: this.#monitors.map((monitor) => monitor.snapshot()) };
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { pathname } = new URL(request.url ?? '/', 'http://dashboard');
    const target = request.method === 'POST' && /^\/pi\/(\d+)\/(?:restart|script\/(\d+))$/.exec(pathname);
    if (target) {
      await this.#act(request, response, this.#monitors[Number(target[1])], target[2] === undefined ? undefined : Number(target[2]));
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      send(response, 405, 'text/plain; charset=utf-8', 'Not allowed', { Allow: 'GET, HEAD' });
      return;
    }
    const file = FILES[pathname];
    if (file) {
      send(response, 200, file.type, read(file.path));
    } else if (pathname === '/state') {
      send(response, 200, 'application/json; charset=utf-8', JSON.stringify(this.state()));
    } else {
      send(response, 404, 'text/plain; charset=utf-8', 'Not found');
    }
  }

  /** `POST /pi/<index>/restart` or `/pi/<index>/script/<index>` with a JSON body, from the home network and to it. */
  async #act(request: IncomingMessage, response: ServerResponse, monitor: Shown | undefined, index: number | undefined): Promise<void> {
    request.resume();
    const script = index === undefined ? undefined : monitor?.config.scripts[index];
    if (!monitor || (index !== undefined && !script)) {
      json(response, 404, { error: 'No such Pi or script' });
    } else if (!this.#restart) {
      json(response, 403, { error: 'The buttons are switched off in the settings' });
    } else if (!isLocalAddress(request.socket.remoteAddress) || !isLocalHost(request.headers.host)) {
      json(response, 403, { error: 'Only from the home network' });
    } else if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
      json(response, 415, { error: 'Send JSON' });
    } else {
      try {
        if (script) {
          // How it went shows in the state.
          void monitor.runScript(script);
        } else {
          await monitor.restart();
        }
        json(response, 200, { ok: true });
      } catch (error) {
        json(response, 502, { error: (error as Error).message });
      }
    }
  }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(body));
}

function send(response: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}): void {
  if (response.headersSent) {
    return;
  }
  response.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra });
  response.end(response.req.method === 'HEAD' ? undefined : body);
}
