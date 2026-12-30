import assert from 'node:assert/strict';
import test from 'node:test';
import { HidEventKind } from '../osmium-input/index.mts';
import { B8G_DISPLAY_PROTOCOL_VERSION } from '../sectium-device/display-protocol.mts';
import { CLIPBOARD_KIND_TEXT } from '../sectium-device/display-portal-ext.mts';
import { OsmiumWebSink, type WebRtcSignalingSession } from './index.mts';
import { verifyMtlsHandshake } from './mtls-gate.mts';

test('OsmiumWebSink serves viewport, transport plan, HID routing, and portal-ext over HTTP', async () => {
  const sink = new OsmiumWebSink();
  const { url } = await sink.listen({ port: 0 });
  try {
    const htmlRes = await fetch(`${url}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /osmium-web-sink/);

    const planRes = await fetch(`${url}/api/transport-plan`);
    assert.equal(planRes.status, 200);
    const plan = (await planRes.json()) as {
      profile: string;
      encryption: string;
      isHardwareCodec: boolean;
      dependencies: Array<{ repo: string }>;
    };
    assert.equal(plan.profile, 'web-rtc-https');
    assert.equal(plan.encryption, 'https-tls-1.3+webrtc-dtls-srtp');
    assert.equal(plan.isHardwareCodec, false);
    assert.ok(plan.dependencies.some((d) => d.repo === 'awesome-os/win-omarchy'));
    assert.ok(plan.dependencies.some((d) => d.repo === 'awesome-os/UGDF'));

    const inputRes = await fetch(`${url}/api/input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: HidEventKind.POINTER_DOWN, headId: 0, modifiers: 0, code: 1, x: 40, y: 20 }),
    });
    assert.equal(inputRes.status, 200);
    const inputJson = (await inputRes.json()) as { state: { eventsHandled: number } };
    assert.equal(inputJson.state.eventsHandled, 1);

    const extRes = await fetch(`${url}/api/portal-ext`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'clipboard.offer',
        channel: 'command',
        timestamp: 1_700_000_000_000,
        changeId: 42,
        kinds: CLIPBOARD_KIND_TEXT,
        heardRemoteChangeId: 0,
      }),
    });
    assert.equal(extRes.status, 200);
    const extJson = (await extRes.json()) as { result: { ok: boolean; action: string } };
    assert.equal(extJson.result.ok, true);
    assert.equal(extJson.result.action, 'offer-accepted');
  } finally {
    await sink.close();
  }
});

test('OsmiumWebSink enforces fail-closed input.send and clipboard.ask capability scopes', async () => {
  const sink = new OsmiumWebSink({ grantedScopes: ['display.view'] });
  const { url } = await sink.listen({ port: 0 });
  try {
    const inputRes = await fetch(`${url}/api/input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: HidEventKind.POINTER_DOWN, headId: 0, modifiers: 0, code: 1, x: 10, y: 10 }),
    });
    assert.equal(inputRes.status, 403);

    const extRes = await fetch(`${url}/api/portal-ext`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'clipboard.offer',
        channel: 'command',
        timestamp: 1_700_000_000_000,
        changeId: 42,
        kinds: CLIPBOARD_KIND_TEXT,
        heardRemoteChangeId: 0,
      }),
    });
    assert.equal(extRes.status, 403);
  } finally {
    await sink.close();
  }
});

test('OsmiumWebSink WebRTC signaling round-trip stores offer, answer, and ICE per sessionId', async () => {
  const sink = new OsmiumWebSink({ grantedScopes: ['display.view'] });
  const { url } = await sink.listen({ port: 0 });
  try {
    const sessionId = 'peer-session-01';
    const offerSdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    const answerSdp = 'v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    const iceCandidate = 'candidate:1 1 udp 2122260223 192.0.2.1 54400 typ host';

    const offerRes = await fetch(`${url}/api/webrtc/offer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, type: 'offer', sdp: offerSdp }),
    });
    assert.equal(offerRes.status, 200);
    const offerJson = (await offerRes.json()) as { ok: boolean; session: WebRtcSignalingSession };
    assert.equal(offerJson.ok, true);
    assert.equal(offerJson.session.offer?.sdp, offerSdp);
    assert.equal(offerJson.session.isHardwareCodec, false);

    const badAnswerRes = await fetch(`${url}/api/webrtc/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, type: 'offer', sdp: answerSdp }),
    });
    assert.equal(badAnswerRes.status, 400);

    const answerRes = await fetch(`${url}/api/webrtc/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, type: 'answer', sdp: answerSdp }),
    });
    assert.equal(answerRes.status, 200);

    const iceRes = await fetch(`${url}/api/webrtc/ice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, candidate: iceCandidate, sdpMid: '0', sdpMLineIndex: 0 }),
    });
    assert.equal(iceRes.status, 200);

    const stateRes = await fetch(`${url}/api/webrtc/state?sessionId=${encodeURIComponent(sessionId)}`);
    assert.equal(stateRes.status, 200);
    const stateJson = (await stateRes.json()) as {
      session: WebRtcSignalingSession;
      isHardwareCodec: boolean;
    };
    assert.equal(stateJson.isHardwareCodec, false);
    assert.equal(stateJson.session.sessionId, sessionId);
    assert.equal(stateJson.session.offer?.type, 'offer');
    assert.equal(stateJson.session.answer?.type, 'answer');
    assert.equal(stateJson.session.candidates.length, 1);
    assert.equal(stateJson.session.candidates[0]?.candidate, iceCandidate);
    assert.equal(stateJson.session.candidates[0]?.sdpMLineIndex, 0);

    const missingRes = await fetch(`${url}/api/webrtc/state?sessionId=does-not-exist`);
    assert.equal(missingRes.status, 404);
  } finally {
    await sink.close();
  }
});

test('OsmiumWebSink WebRTC signaling endpoints fail closed without display.view scope', async () => {
  const sink = new OsmiumWebSink({ grantedScopes: ['input.send'] });
  const { url } = await sink.listen({ port: 0 });
  try {
    const offerRes = await fetch(`${url}/api/webrtc/offer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's1', type: 'offer', sdp: 'v=0\r\n' }),
    });
    assert.equal(offerRes.status, 403);

    const answerRes = await fetch(`${url}/api/webrtc/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's1', type: 'answer', sdp: 'v=0\r\n' }),
    });
    assert.equal(answerRes.status, 403);

    const iceRes = await fetch(`${url}/api/webrtc/ice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's1', candidate: 'candidate:1 1 udp 1 127.0.0.1 9 typ host' }),
    });
    assert.equal(iceRes.status, 403);

    const stateRes = await fetch(`${url}/api/webrtc/state?sessionId=s1`);
    assert.equal(stateRes.status, 403);
  } finally {
    await sink.close();
  }
});

test('verifyMtlsHandshake enforces timing-safe token, triplet pin, and scope subset intersection', () => {
  const config = {
    expectedToken: 'ephemeral-test-token-value-0123456789',
    expectedTriplet: '0.0.0-tb51ed57c.d0dcda73.daa72092.0',
    allowedScopes: ['display.view', 'input.send'] as const,
  };

  const ok = verifyMtlsHandshake(config, {
    token: config.expectedToken,
    triplet: config.expectedTriplet,
    requestedScopes: ['display.view', 'clipboard.ask', 'display.view'],
  });
  assert.deepEqual(ok, {
    ok: true,
    profile: 'native-mtls',
    grantedScopes: ['display.view'],
    triplet: config.expectedTriplet,
    isHardwareCodec: false,
  });

  const badToken = verifyMtlsHandshake(config, {
    token: 'wrong-token',
    triplet: config.expectedTriplet,
    requestedScopes: ['display.view'],
  });
  assert.deepEqual(badToken, { ok: false, reason: 'invalid-token' });

  const sameLenBadToken = verifyMtlsHandshake(config, {
    token: 'ephemeral-test-token-value-9876543210',
    triplet: config.expectedTriplet,
    requestedScopes: ['display.view'],
  });
  assert.deepEqual(sameLenBadToken, { ok: false, reason: 'invalid-token' });

  const badTriplet = verifyMtlsHandshake(config, {
    token: config.expectedToken,
    triplet: '0.0.0-t00000000.00000000.00000000.0',
    requestedScopes: ['display.view'],
  });
  assert.deepEqual(badTriplet, { ok: false, reason: 'triplet-pin-mismatch' });

  const emptyIntersection = verifyMtlsHandshake(config, {
    token: config.expectedToken,
    triplet: config.expectedTriplet,
    requestedScopes: ['audio.play'],
  });
  assert.deepEqual(emptyIntersection, { ok: false, reason: 'empty-scope-intersection' });

  const misconfigured = verifyMtlsHandshake(
    { ...config, expectedToken: '' },
    { token: 'x', triplet: config.expectedTriplet, requestedScopes: ['display.view'] },
  );
  assert.deepEqual(misconfigured, { ok: false, reason: 'gate-misconfigured-token' });
});
