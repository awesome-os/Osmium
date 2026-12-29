/**
 * @file osmium-web-sink/index.mts
 * @description Zero-dependency capability-gated Browser Display Sink for
 * `awesome-os/Osmium`, wired directly to `RemoteDisplaySession` (`osmium-input`
 * + `sectium-device/display-portal-ext`).
 *
 * Implements the `web-rtc-https` edge contract aligned with
 * `awesome-os/win-omarchy` and `awesome-os/UGDF`:
 *   - `GET  /`                   — HTML viewport shell & live HUD
 *   - `GET  /api/transport-plan` — aligned SemVer-Triplet pins & capability scopes
 *   - `GET  /api/state`          — session state snapshot
 *   - `GET  /api/events`         — SSE live state updates
 *   - `POST /api/input`          — capability-gated (`input.send`) HID forwarding
 *   - `POST /api/portal-ext`     — capability-gated (`clipboard.ask`) portal ext
 *
 * Strictly `erasableSyntaxOnly: true` & zero npm dependencies.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HidEvent } from '../osmium-input/index.mts';
import {
  createRemoteDisplaySession,
  type RemoteDisplaySession,
} from '../sectium-device/remote-session.mts';

export type DisplayCapabilityScope =
  | 'display.view'
  | 'input.send'
  | 'clipboard.ask'
  | 'audio.play';

export interface OsmiumTransportPlan {
  readonly profile: 'web-rtc-https';
  readonly encryption: 'https-tls-1.3+webrtc-dtls-srtp';
  readonly framing: 'ugdf-wire-v1-over-datachannel';
  readonly authModel: 'capability-token-over-https';
  readonly grantedScopes: readonly DisplayCapabilityScope[];
  readonly ivshmemMagic: '0x53485649';
  readonly isHardwareCodec: false;
  readonly dependencies: readonly { readonly repo: string; readonly triplet: string }[];
}

export interface OsmiumWebSinkState {
  readonly compositor: 'osmium';
  readonly geometryGen: number;
  readonly inFlightFrames: number;
  readonly eventsHandled: number;
  readonly grantedScopes: readonly DisplayCapabilityScope[];
  readonly isHardwareCodec: false;
}

export interface OsmiumWebSinkOptions {
  readonly port?: number;
  readonly host?: string;
  readonly grantedScopes?: readonly DisplayCapabilityScope[];
  readonly session?: RemoteDisplaySession;
}

const DEFAULT_WEB_SINK_SCOPES: readonly DisplayCapabilityScope[] = [
  'display.view',
  'input.send',
  'clipboard.ask',
];

export function renderOsmiumWebSinkHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Osmium Web Sink — web-rtc-https Transport Edge</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #0b0e14; color: #e6edf6; font: 14px/1.5 system-ui, -apple-system, sans-serif; min-height: 100vh; display: flex; flex-direction: column; }
  header { padding: 14px 20px; background: #111622; border-bottom: 1px solid #243047; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
  main { flex: 1; display: grid; place-items: center; padding: 24px; }
  .card { max-width: 680px; width: 100%; background: #161d2e; border: 1px solid #243047; border-radius: 12px; padding: 20px; }
  pre { background: #070a10; border: 1px solid #243047; border-radius: 8px; padding: 12px; font: 12px/1.5 ui-monospace, monospace; color: #93c5fd; overflow: auto; margin-top: 12px; }
  .pill { font: 11px ui-monospace, monospace; padding: 2px 8px; border-radius: 999px; border: 1px solid #243047; color: #38bdf8; }
</style>
</head>
<body>
<header>
  <strong>awesome-os / Osmium <span style="color:#38bdf8">// osmium-web-sink</span></strong>
  <span class="pill" id="profile-pill">web-rtc-https</span>
</header>
<main>
  <div class="card">
    <div>Session state (<code>isHardwareCodec: false</code> until live encode/decode attaches)</div>
    <pre id="state">Connecting...</pre>
  </div>
</main>
<script type="module">
  const stateEl = document.getElementById('state');
  const pillEl = document.getElementById('profile-pill');
  const plan = await fetch('/api/transport-plan').then((r) => r.json());
  pillEl.textContent = plan.profile + ' · ' + plan.grantedScopes.join(', ');
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    stateEl.textContent = JSON.stringify({ state: JSON.parse(ev.data), plan }, null, 2);
  };
</script>
</body>
</html>`;
}

export class OsmiumWebSink {
  readonly session: RemoteDisplaySession;
  readonly #server: http.Server;
  readonly #sseClients = new Set<http.ServerResponse>();
  #grantedScopes = new Set<DisplayCapabilityScope>(DEFAULT_WEB_SINK_SCOPES);
  #eventsHandled = 0;

  constructor(options: Pick<OsmiumWebSinkOptions, 'grantedScopes' | 'session'> = {}) {
    this.session = options.session ?? createRemoteDisplaySession();
    if (options.grantedScopes) {
      this.#grantedScopes = new Set(options.grantedScopes);
    }
    this.#server = http.createServer((req, res) => {
      void this.#handleRequest(req, res);
    });
  }

  getTransportPlan(): OsmiumTransportPlan {
    return {
      profile: 'web-rtc-https',
      encryption: 'https-tls-1.3+webrtc-dtls-srtp',
      framing: 'ugdf-wire-v1-over-datachannel',
      authModel: 'capability-token-over-https',
      grantedScopes: [...this.#grantedScopes],
      ivshmemMagic: '0x53485649',
      isHardwareCodec: false,
      dependencies: [
        { repo: 'awesome-os/win-omarchy', triplet: '0.0.0-tb695c79c.8d5617aa.76e8b257.0' },
        { repo: 'awesome-os/UGDF', triplet: '0.0.0-t60bf55eb.a324f024.6ebcd7f7.0' },
        { repo: 'awesome-os/Osmium', triplet: '0.0.0-tb51ed57c.d0dcda73.daa72092.0' },
      ],
    };
  }

  getState(): OsmiumWebSinkState {
    return {
      compositor: 'osmium',
      geometryGen: this.session.getGeometryGen(),
      inFlightFrames: this.session.inFlightCount(),
      eventsHandled: this.#eventsHandled,
      grantedScopes: [...this.#grantedScopes],
      isHardwareCodec: false,
    };
  }

  async listen(options: OsmiumWebSinkOptions = {}): Promise<{ url: string; port: number }> {
    if (options.grantedScopes) {
      this.#grantedScopes = new Set(options.grantedScopes);
    }
    const port = options.port ?? 4820;
    const host = options.host ?? '127.0.0.1';
    await new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(port, host, () => resolve());
    });
    const addr = this.#server.address() as AddressInfo;
    return { url: `http://${host}:${addr.port}`, port: addr.port };
  }

  broadcastState(): void {
    const payload = `data: ${JSON.stringify(this.getState())}\n\n`;
    for (const res of this.#sseClients) {
      res.write(payload);
    }
  }

  async close(): Promise<void> {
    for (const res of this.#sseClients) {
      res.end();
    }
    this.#sseClients.clear();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  async #handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = req.url ?? '/';

    if (req.method === 'GET' && url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(renderOsmiumWebSinkHtml());
      return;
    }

    if (req.method === 'GET' && url === '/api/transport-plan') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(this.getTransportPlan()));
      return;
    }

    if (req.method === 'GET' && url === '/api/state') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(this.getState()));
      return;
    }

    if (req.method === 'GET' && url === '/api/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      this.#sseClients.add(res);
      res.write(`data: ${JSON.stringify(this.getState())}\n\n`);
      req.on('close', () => {
        this.#sseClients.delete(res);
      });
      return;
    }

    if (req.method === 'POST' && url === '/api/input') {
      if (!this.#grantedScopes.has('input.send')) {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Capability denied: missing input.send scope' }));
        return;
      }
      const body = await this.#readJson(req);
      const ev: HidEvent = {
        kind: Number(body.kind) as HidEvent['kind'],
        headId: Number(body.headId ?? 0),
        modifiers: Number(body.modifiers ?? 0),
        code: Number(body.code ?? 0),
        x: Number(body.x ?? 0),
        y: Number(body.y ?? 0),
        ...(body.geometryGen !== undefined ? { geometryGen: Number(body.geometryGen) } : {}),
      };
      const result = this.session.handleHidInput(ev);
      this.#eventsHandled += 1;
      const state = this.getState();
      this.broadcastState();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ result, state }));
      return;
    }

    if (req.method === 'POST' && url === '/api/portal-ext') {
      if (!this.#grantedScopes.has('clipboard.ask')) {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Capability denied: missing clipboard.ask scope' }));
        return;
      }
      const body = await this.#readJson(req);
      const result = this.session.handlePortalExt(body);
      this.#eventsHandled += 1;
      const state = this.getState();
      this.broadcastState();
      res.writeHead(result.ok ? 200 : 400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ result, state }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  async #readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString('utf8');
    return text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {};
  }
}
