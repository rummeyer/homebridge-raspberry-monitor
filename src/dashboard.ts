/**
 * A page for a browser on the home network with what each Pi reads. Served by
 * the plugin itself, without the Homebridge login. It changes nothing.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

import type { PiMonitor, PiSnapshot } from './monitor.ts';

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
  pis: PiSnapshot[];
}

type Shown = Pick<PiMonitor, 'snapshot'>;

export class Dashboard {
  readonly #monitors: Shown[];
  readonly #server: Server;

  constructor(monitors: Shown[]) {
    this.#monitors = monitors;
    this.#server = createServer((request, response) => {
      try {
        this.#handle(request, response);
      } catch {
        send(response, 500, 'text/plain; charset=utf-8', 'Something went wrong');
      }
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
    return { version: VERSION, pis: this.#monitors.map((monitor) => monitor.snapshot()) };
  }

  #handle(request: IncomingMessage, response: ServerResponse): void {
    const { pathname } = new URL(request.url ?? '/', 'http://dashboard');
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

}

function send(response: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}): void {
  if (response.headersSent) {
    return;
  }
  response.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra });
  response.end(response.req.method === 'HEAD' ? undefined : body);
}
