import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sendMtlsHandshake, startMtlsGateServer } from './mtls-server.mts';

interface EphemeralPki {
  readonly dir: string;
  readonly caCert: Buffer;
  readonly serverKey: Buffer;
  readonly serverCert: Buffer;
  readonly clientKey: Buffer;
  readonly clientCert: Buffer;
}

function findOpenssl(): string | null {
  const candidates =
    process.platform === 'win32'
      ? ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe']
      : ['openssl'];

  for (const bin of candidates) {
    if (bin !== 'openssl' && !existsSync(bin)) {
      continue;
    }
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {
      continue;
    }
  }
  return null;
}

function generateEphemeralPki(opensslBin: string): EphemeralPki {
  const dir = mkdtempSync(join(tmpdir(), 'osmium-mtls-test-'));
  const caKeyPath = join(dir, 'ca.key');
  const caCertPath = join(dir, 'ca.crt');
  const serverKeyPath = join(dir, 'server.key');
  const serverCsrPath = join(dir, 'server.csr');
  const serverExtPath = join(dir, 'server.ext');
  const serverCertPath = join(dir, 'server.crt');
  const clientKeyPath = join(dir, 'client.key');
  const clientCsrPath = join(dir, 'client.csr');
  const clientCertPath = join(dir, 'client.crt');

  const run = (args: string[]): void => {
    execFileSync(opensslBin, args, { stdio: 'ignore' });
  };

  // Ephemeral test CA
  run(['genrsa', '-out', caKeyPath, '2048']);
  run([
    'req',
    '-x509',
    '-new',
    '-nodes',
    '-key',
    caKeyPath,
    '-sha256',
    '-days',
    '1',
    '-subj',
    '/CN=osmium-ephemeral-ca',
    '-out',
    caCertPath,
  ]);

  // Ephemeral server cert with SAN for 127.0.0.1 / localhost
  run(['genrsa', '-out', serverKeyPath, '2048']);
  run([
    'req',
    '-new',
    '-key',
    serverKeyPath,
    '-subj',
    '/CN=127.0.0.1',
    '-out',
    serverCsrPath,
  ]);
  writeFileSync(
    serverExtPath,
    'subjectAltName=IP:127.0.0.1,DNS:localhost\nextendedKeyUsage=serverAuth\n',
    'utf8',
  );
  run([
    'x509',
    '-req',
    '-in',
    serverCsrPath,
    '-CA',
    caCertPath,
    '-CAkey',
    caKeyPath,
    '-CAcreateserial',
    '-out',
    serverCertPath,
    '-days',
    '1',
    '-sha256',
    '-extfile',
    serverExtPath,
  ]);

  // Ephemeral client cert
  run(['genrsa', '-out', clientKeyPath, '2048']);
  run([
    'req',
    '-new',
    '-key',
    clientKeyPath,
    '-subj',
    '/CN=osmium-ephemeral-client',
    '-out',
    clientCsrPath,
  ]);
  run([
    'x509',
    '-req',
    '-in',
    clientCsrPath,
    '-CA',
    caCertPath,
    '-CAkey',
    caKeyPath,
    '-CAcreateserial',
    '-out',
    clientCertPath,
    '-days',
    '1',
    '-sha256',
  ]);

  return {
    dir,
    caCert: readFileSync(caCertPath),
    serverKey: readFileSync(serverKeyPath),
    serverCert: readFileSync(serverCertPath),
    clientKey: readFileSync(clientKeyPath),
    clientCert: readFileSync(clientCertPath),
  };
}

test('mTLS 1.3 gate server verifies valid handshake and rejects wrong token or triplet', async (t) => {
  const opensslBin = findOpenssl();
  if (!opensslBin) {
    t.skip('openssl is not installed on this host; skipping live mTLS 1.3 integration test');
    return;
  }

  const pki = generateEphemeralPki(opensslBin);
  const expectedToken = 'ephemeral-mtls-token-0123456789abcdef';
  const expectedTriplet = '0.0.0-tb51ed57c.d0dcda73.daa72092.0';
  const gate = await startMtlsGateServer({
    key: pki.serverKey,
    cert: pki.serverCert,
    ca: pki.caCert,
    expectedToken,
    expectedTriplet,
    grantedScopes: ['display.view', 'input.send'],
  });

  try {
    // 1. Valid mTLS + valid token + matching triplet -> allowed: true
    const okRes = await sendMtlsHandshake({
      host: gate.host,
      port: gate.port,
      key: pki.clientKey,
      cert: pki.clientCert,
      ca: pki.caCert,
      request: {
        token: expectedToken,
        binaryTriplet: expectedTriplet,
        requestedScopes: ['display.view', 'clipboard.ask'],
      },
    });
    assert.deepEqual(okRes, {
      allowed: true,
      ok: true,
      profile: 'native-mtls',
      grantedScopes: ['display.view'],
      triplet: expectedTriplet,
      isHardwareCodec: false,
    });

    // 2. Wrong token -> allowed: false
    const badTokenRes = await sendMtlsHandshake({
      host: gate.host,
      port: gate.port,
      key: pki.clientKey,
      cert: pki.clientCert,
      ca: pki.caCert,
      request: {
        token: 'wrong-token-value',
        binaryTriplet: expectedTriplet,
        requestedScopes: ['display.view'],
      },
    });
    assert.equal(badTokenRes.allowed, false);
    assert.equal(badTokenRes.ok, false);
    assert.equal(badTokenRes.reason, 'invalid-token');

    // 3. Wrong triplet -> allowed: false
    const badTripletRes = await sendMtlsHandshake({
      host: gate.host,
      port: gate.port,
      key: pki.clientKey,
      cert: pki.clientCert,
      ca: pki.caCert,
      request: {
        token: expectedToken,
        binaryTriplet: '0.0.0-t00000000.00000000.00000000.0',
        requestedScopes: ['display.view'],
      },
    });
    assert.equal(badTripletRes.allowed, false);
    assert.equal(badTripletRes.ok, false);
    assert.equal(badTripletRes.reason, 'triplet-pin-mismatch');
  } finally {
    await gate.close();
    rmSync(pki.dir, { recursive: true, force: true });
  }
});
