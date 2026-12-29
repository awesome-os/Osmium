import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  HidEventKind,
  HidModifier,
  SectiumInputKind,
  type InputHitTester,
} from '../osmium-input/index.mts';
import { B8G_DISPLAY_PROTOCOL_VERSION } from './display-protocol.mts';
import { CLIPBOARD_KIND_TEXT } from './display-portal-ext.mts';
import {
  createRemoteDisplaySession,
  type FramePacerLike,
} from './remote-session.mts';

const NOW = 1_700_000_000_000;

function createMockPacer(maxInFlight: number): FramePacerLike & {
  sent: Array<{ id: number; sentAtUs: number }>;
  acked: Array<{ id: number; decodeUs: number }>;
} {
  const inFlight = new Set<number>();
  const sent: Array<{ id: number; sentAtUs: number }> = [];
  const acked: Array<{ id: number; decodeUs: number }> = [];

  return {
    sent,
    acked,
    canSendFrame(): boolean {
      return inFlight.size < maxInFlight;
    },
    sendFrame(id: number, sentAtUs: number): void {
      inFlight.add(id);
      sent.push({ id, sentAtUs });
    },
    ackFrame(id: number, decodeUs: number): void {
      inFlight.delete(id);
      acked.push({ id, decodeUs });
    },
    inFlightCount(): number {
      return inFlight.size;
    },
  };
}

describe('createRemoteDisplaySession', () => {
  it('manages geometry generation and drops stale pointer presses/moves', () => {
    const hitTester: InputHitTester = {
      hitTest(_headId, x, y) {
        return {
          elementId: 42,
          surfaceSlot: 1,
          actorId: 1n,
          localX: x,
          localY: y,
        };
      },
    };
    const session = createRemoteDisplaySession({
      initialGeometryGen: 3,
      hitTester,
    });

    assert.equal(session.getGeometryGen(), 3);

    // Stale pointer down is dropped and does not emit SectiumInputEvent.
    const staleDown = session.handleHidInput({
      kind: HidEventKind.POINTER_DOWN,
      headId: 0,
      modifiers: HidModifier.NONE,
      code: 1,
      x: 100,
      y: 200,
      geometryGen: 2,
    });
    assert.equal(staleDown.routed.dropped, true);
    assert.equal(staleDown.routed.reason, 'stale-geometry');
    assert.equal(staleDown.sectiumInput, null);

    // Stale pointer move is dropped.
    const staleMove = session.handleHidInput({
      kind: HidEventKind.POINTER_MOVE,
      headId: 0,
      modifiers: HidModifier.NONE,
      code: 0,
      x: 120,
      y: 220,
      geometryGen: 2,
    });
    assert.equal(staleMove.routed.dropped, true);
    assert.equal(staleMove.sectiumInput, null);

    // Matching geometry generation is routed and mapped.
    const freshDown = session.handleHidInput({
      kind: HidEventKind.POINTER_DOWN,
      headId: 0,
      modifiers: HidModifier.SHIFT,
      code: 1,
      x: 150,
      y: 250,
      geometryGen: 3,
    });
    assert.equal(freshDown.routed.dropped, undefined);
    assert.equal(freshDown.routed.focusedElementId, 42);
    assert.deepEqual(freshDown.sectiumInput, {
      kind: SectiumInputKind.POINTER_DOWN,
      x: 150,
      y: 250,
      deltaX: 0,
      deltaY: 0,
      button: 1,
      keyCode: 0,
      modifiers: HidModifier.SHIFT,
      unicodeChar: 0,
    });

    // Advance geometry gen and verify stale release still passes through.
    session.setGeometryGen(4);
    assert.equal(session.getGeometryGen(), 4);
    const staleUp = session.handleHidInput({
      kind: HidEventKind.POINTER_UP,
      headId: 0,
      modifiers: HidModifier.NONE,
      code: 1,
      x: 150,
      y: 250,
      geometryGen: 3,
    });
    assert.equal(staleUp.routed.dropped, undefined);
    assert.equal(staleUp.sectiumInput?.kind, SectiumInputKind.POINTER_UP);
  });

  it('routes keyboard shortcuts and maps key events', () => {
    const session = createRemoteDisplaySession();
    let fired = 0;
    session.inputRouter.shortcuts.register('ctrl+k', () => {
      fired += 1;
    });

    const keyDown = session.handleHidInput({
      kind: HidEventKind.KEY_DOWN,
      headId: 0,
      modifiers: HidModifier.CTRL,
      code: 'k'.charCodeAt(0),
      x: 0,
      y: 0,
    });
    assert.equal(fired, 1);
    assert.equal(keyDown.routed.shortcutMatched, true);
    assert.equal(keyDown.sectiumInput?.kind, SectiumInputKind.KEY_DOWN);
    assert.equal(keyDown.sectiumInput?.keyCode, 'k'.charCodeAt(0));
  });

  it('validates and routes portal extension frames through ClipboardOfferTracker', () => {
    const session = createRemoteDisplaySession();

    // Invalid frame fails validation cleanly.
    const invalid = session.handlePortalExt({
      protocol: 'bad-proto',
      op: 'clipboard.ask',
      channel: 'command',
      timestamp: NOW,
      changeId: 1,
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.action, 'invalid');
    assert.match(invalid.reason ?? '', /protocol/);

    // First clipboard.offer is accepted.
    const offer1 = session.handlePortalExt({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.offer',
      channel: 'command',
      timestamp: NOW,
      changeId: 5,
      kinds: CLIPBOARD_KIND_TEXT,
      heardRemoteChangeId: 0,
    });
    assert.equal(offer1.ok, true);
    assert.equal(offer1.action, 'offer-accepted');

    // Duplicate/older offer is ignored.
    const offerDup = session.handlePortalExt({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.offer',
      channel: 'command',
      timestamp: NOW,
      changeId: 5,
      kinds: CLIPBOARD_KIND_TEXT,
      heardRemoteChangeId: 0,
    });
    assert.equal(offerDup.ok, true);
    assert.equal(offerDup.action, 'offer-ignored');

    // clipboard.ask is claimed exactly once.
    const ask1 = session.handlePortalExt({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.ask',
      channel: 'command',
      timestamp: NOW,
      changeId: 5,
    });
    assert.equal(ask1.ok, true);
    assert.equal(ask1.action, 'ask-claimed');

    const ask2 = session.handlePortalExt({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.ask',
      channel: 'command',
      timestamp: NOW,
      changeId: 5,
    });
    assert.equal(ask2.ok, true);
    assert.equal(ask2.action, 'ask-ignored');

    // Local change guards against stale remote offer.
    session.clipboardTracker.noteLocalChange(10);
    const staleOffer = session.handlePortalExt({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.offer',
      channel: 'command',
      timestamp: NOW,
      changeId: 6,
      kinds: CLIPBOARD_KIND_TEXT,
      heardRemoteChangeId: 9,
    });
    assert.equal(staleOffer.ok, true);
    assert.equal(staleOffer.action, 'offer-ignored');

    // Other valid portal ext frames pass through.
    const link = session.handlePortalExt({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'link.open',
      channel: 'command',
      timestamp: NOW,
      url: 'https://example.com',
    });
    assert.equal(link.ok, true);
    assert.equal(link.action, 'passthrough');
    assert.equal(link.frame?.op, 'link.open');

    // Disallowed link scheme is rejected.
    const badLink = session.handlePortalExt({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'link.open',
      channel: 'command',
      timestamp: NOW,
      url: 'javascript:alert(1)',
    });
    assert.equal(badLink.ok, false);
    assert.equal(badLink.action, 'invalid');
  });

  it('delegates frame dispatch and ack to optional FramePacerLike', () => {
    const pacer = createMockPacer(2);
    const session = createRemoteDisplaySession({ pacer });

    assert.equal(session.inFlightCount(), 0);
    assert.equal(session.tryDispatchFrame(1, 1000), true);
    assert.equal(session.tryDispatchFrame(2, 2000), true);
    assert.equal(session.inFlightCount(), 2);

    // Exhausted credits block dispatch.
    assert.equal(session.tryDispatchFrame(3, 3000), false);
    assert.equal(pacer.sent.length, 2);

    // Acking frees a credit.
    session.ackFrame(1, 450);
    assert.equal(session.inFlightCount(), 1);
    assert.equal(session.tryDispatchFrame(3, 3500), true);
    assert.equal(session.inFlightCount(), 2);
    assert.deepEqual(pacer.acked, [{ id: 1, decodeUs: 450 }]);
  });

  it('works cleanly without a pacer configured', () => {
    const session = createRemoteDisplaySession();

    assert.equal(session.tryDispatchFrame(1, 100), true);
    assert.equal(session.tryDispatchFrame(2, 200), true);
    assert.equal(session.inFlightCount(), 0);
    assert.doesNotThrow(() => session.ackFrame(1, 50));
  });
});
