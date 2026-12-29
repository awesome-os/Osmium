import assert from 'node:assert/strict';
import test from 'node:test';
import { HidEventKind } from '../osmium-input/index.mts';
import { B8G_DISPLAY_PROTOCOL_VERSION } from '../sectium-device/display-protocol.mts';
import { CLIPBOARD_KIND_TEXT } from '../sectium-device/display-portal-ext.mts';
import { OsmiumWebSink } from './index.mts';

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
