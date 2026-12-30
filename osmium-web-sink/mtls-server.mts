/**
 * @file osmium-web-sink/mtls-server.mts
 * @description Zero-dependency `node:tls` mTLS 1.3 transport wrapper around
 * `verifyMtlsHandshake()` from `./mtls-gate.mts`.
 *
 * Wire protocol:
 *   - Mutual TLS 1.3 (`requestCert: true`, `rejectUnauthorized: true`,
 *     `minVersion: 'TLSv1.3'`).
 *   - Client sends a single newline-delimited JSON handshake:
 *     `{ token, binaryTriplet, requestedScopes }\n`
 *   - Server runs `verifyMtlsHandshake()`, replies with a single
 *     newline-delimited JSON result (`{ allowed, ...MtlsHandshakeResult }\n`),
 *     and closes the socket cleanly.
 *
 * Strictly `erasableSyntaxOnly: true` & zero npm dependencies.
 */
import type { AddressInfo } from 'node:net';
import tls from 'node:tls';
import type { DisplayCapabilityScope } from './index.mts';
import {
  verifyMtlsHandshake,
  type MtlsHandshakeResult,
} from './mtls-gate.mts';

export type MtlsCertInput = string | Buffer;

export interface MtlsGateServerOptions {
  readonly key: MtlsCertInput;
  readonly cert: MtlsCertInput;
  readonly ca: MtlsCertInput;
  readonly expectedToken: string;
  readonly expectedTriplet: string;
  readonly grantedScopes: readonly DisplayCapabilityScope[];
  readonly port?: number;
  readonly host?: string;
}

export interface MtlsWireHandshakeRequest {
  readonly token?: unknown;
  readonly binaryTriplet?: unknown;
  readonly triplet?: unknown;
  readonly requestedScopes?: unknown;
}

export type MtlsGateServerResponse =
  | (Extract<MtlsHandshakeResult, { readonly ok: true }> & {
      readonly allowed: true;
    })
  | (Extract<MtlsHandshakeResult, { readonly ok: false }> & {
      readonly allowed: false;
    })
  | {
      readonly allowed: false;
      readonly ok: false;
      readonly reason: 'invalid-json' | 'handshake-too-large';
    };

export interface MtlsGateServerHandle {
  readonly server: tls.Server;
  readonly host: string;
  readonly port: number;
  readonly close: () => Promise<void>;
}

export interface SendMtlsHandshakeOptions {
  readonly host: string;
  readonly port: number;
  readonly key: MtlsCertInput;
  readonly cert: MtlsCertInput;
  readonly ca: MtlsCertInput;
  readonly request: MtlsWireHandshakeRequest;
  readonly servername?: string;
  readonly timeoutMs?: number;
}

const MAX_HANDSHAKE_BYTES = 16_384;

function toGateResponse(result: MtlsHandshakeResult): MtlsGateServerResponse {
  if (result.ok) {
    return { allowed: true, ...result };
  }
  return { allowed: false, ...result };
}

function sendJsonAndClose(
  socket: tls.TLSSocket,
  response: MtlsGateServerResponse,
): void {
  if (!socket.destroyed && socket.writable) {
    socket.end(`${JSON.stringify(response)}\n`);
  }
}

/**
 * Start a mutual-TLS 1.3 gate server that verifies one newline-delimited JSON
 * capability-token handshake per connection and closes the socket cleanly.
 */
export async function startMtlsGateServer(
  options: MtlsGateServerOptions,
): Promise<MtlsGateServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 0;

  const server = tls.createServer(
    {
      key: options.key,
      cert: options.cert,
      ca: options.ca,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.3',
    },
    (socket) => {
      let buffer = '';
      let handled = false;

      const finish = (response: MtlsGateServerResponse): void => {
        if (handled) {
          return;
        }
        handled = true;
        sendJsonAndClose(socket, response);
      };

      socket.setEncoding('utf8');
      socket.on('error', () => {
        if (!socket.destroyed) {
          socket.destroy();
        }
      });

      socket.on('data', (chunk: string) => {
        if (handled) {
          return;
        }
        buffer += chunk;
        if (Buffer.byteLength(buffer, 'utf8') > MAX_HANDSHAKE_BYTES) {
          finish({ allowed: false, ok: false, reason: 'handshake-too-large' });
          return;
        }
        const newlineIdx = buffer.indexOf('\n');
        if (newlineIdx === -1) {
          return;
        }
        const line = buffer.slice(0, newlineIdx).trim();
        let parsed: MtlsWireHandshakeRequest;
        try {
          const raw: unknown = JSON.parse(line);
          if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
            finish({ allowed: false, ok: false, reason: 'invalid-json' });
            return;
          }
          parsed = raw as MtlsWireHandshakeRequest;
        } catch {
          finish({ allowed: false, ok: false, reason: 'invalid-json' });
          return;
        }

        const result = verifyMtlsHandshake(
          {
            expectedToken: options.expectedToken,
            expectedTriplet: options.expectedTriplet,
            allowedScopes: options.grantedScopes,
          },
          {
            token: parsed.token,
            triplet:
              parsed.binaryTriplet !== undefined
                ? parsed.binaryTriplet
                : parsed.triplet,
            requestedScopes: parsed.requestedScopes,
          },
        );
        finish(toGateResponse(result));
      });
    },
  );

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      reject(err);
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;

  return {
    server,
    host,
    port: addr.port,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      });
    },
  };
}

/**
 * Connect to an mTLS 1.3 gate server, send a single newline-delimited JSON
 * handshake request, and resolve with the parsed JSON verification response.
 */
export async function sendMtlsHandshake(
  options: SendMtlsHandshakeOptions,
): Promise<MtlsGateServerResponse> {
  return await new Promise<MtlsGateServerResponse>((resolve, reject) => {
    let buffer = '';
    let settled = false;

    const settleResolve = (value: MtlsGateServerResponse): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
    };

    const settleReject = (err: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(err);
    };

    const connectOptions: tls.ConnectionOptions = {
      host: options.host,
      port: options.port,
      key: options.key,
      cert: options.cert,
      ca: options.ca,
      minVersion: 'TLSv1.3',
      rejectUnauthorized: true,
      ...(options.servername !== undefined ? { servername: options.servername } : {}),
    };
    const socket = tls.connect(connectOptions);

    if (options.timeoutMs !== undefined) {
      socket.setTimeout(options.timeoutMs, () => {
        socket.destroy(new Error('mTLS handshake timed out'));
      });
    }

    socket.setEncoding('utf8');

    socket.once('secureConnect', () => {
      socket.write(`${JSON.stringify(options.request)}\n`);
    });

    socket.on('data', (chunk: string) => {
      if (settled) {
        return;
      }
      buffer += chunk;
      const newlineIdx = buffer.indexOf('\n');
      if (newlineIdx === -1) {
        return;
      }
      const line = buffer.slice(0, newlineIdx).trim();
      try {
        const parsed = JSON.parse(line) as MtlsGateServerResponse;
        settleResolve(parsed);
      } catch (err) {
        settleReject(err instanceof Error ? err : new Error(String(err)));
      }
      socket.end();
    });

    socket.once('end', () => {
      if (settled) {
        return;
      }
      const trimmed = buffer.trim();
      if (trimmed.length === 0) {
        settleReject(new Error('mTLS gate closed connection without response'));
        return;
      }
      try {
        const parsed = JSON.parse(trimmed) as MtlsGateServerResponse;
        settleResolve(parsed);
      } catch (err) {
        settleReject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    socket.once('error', (err) => {
      settleReject(err);
    });
  });
}
