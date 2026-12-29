import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { B8G_DISPLAY_PROTOCOL_VERSION } from './display-protocol.mts';
import {
  CLIPBOARD_KIND_ALL_MASK,
  CLIPBOARD_KIND_IMAGE,
  CLIPBOARD_KIND_NONE,
  CLIPBOARD_KIND_PASSWORD,
  CLIPBOARD_KIND_TEXT,
  NOTIFICATION_TEXT_MAX_LEN,
  NOTIFICATION_TITLE_MAX_LEN,
  ClipboardOfferTracker,
  isAllowedLinkUrl,
  validatePortalExtFrame,
  type ClipboardOfferFrame,
} from './display-portal-ext.mts';

const NOW = 1_700_000_000_000;

describe('validatePortalExtFrame', () => {
  it('validates clipboard.offer, clipboard.ask, and clipboard.give frames', () => {
    const offer = validatePortalExtFrame({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.offer',
      channel: 'command',
      timestamp: NOW,
      changeId: 42,
      kinds: CLIPBOARD_KIND_TEXT | CLIPBOARD_KIND_IMAGE,
      heardRemoteChangeId: 7,
    });
    assert.equal(offer.op, 'clipboard.offer');
    if (offer.op === 'clipboard.offer') {
      assert.equal(offer.changeId, 42);
      assert.equal(offer.kinds, 3);
      assert.equal(offer.heardRemoteChangeId, 7);
    }

    const ask = validatePortalExtFrame({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.ask',
      channel: 'command',
      timestamp: NOW,
      changeId: 42,
    });
    assert.equal(ask.op, 'clipboard.ask');

    const giveAvailable = validatePortalExtFrame({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.give',
      channel: 'command',
      timestamp: NOW,
      changeId: 42,
      transferId: 99,
    });
    assert.equal(giveAvailable.op, 'clipboard.give');
    if (giveAvailable.op === 'clipboard.give') {
      assert.equal(giveAvailable.transferId, 99);
    }

    const giveEmpty = validatePortalExtFrame({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'clipboard.give',
      channel: 'command',
      timestamp: NOW,
      changeId: 42,
      transferId: 0,
    });
    assert.equal(giveEmpty.op, 'clipboard.give');
    if (giveEmpty.op === 'clipboard.give') {
      assert.equal(giveEmpty.transferId, 0);
    }
  });

  it('rejects invalid clipboard kinds bitmasks and wrong channels', () => {
    assert.equal(CLIPBOARD_KIND_NONE, 0);
    assert.equal(CLIPBOARD_KIND_TEXT, 1);
    assert.equal(CLIPBOARD_KIND_IMAGE, 2);
    assert.equal(CLIPBOARD_KIND_PASSWORD, 4);
    assert.equal(CLIPBOARD_KIND_ALL_MASK, 7);

    assert.throws(
      () =>
        validatePortalExtFrame({
          protocol: B8G_DISPLAY_PROTOCOL_VERSION,
          op: 'clipboard.offer',
          channel: 'command',
          timestamp: NOW,
          changeId: 1,
          kinds: 8,
          heardRemoteChangeId: 0,
        }),
      /bitmask/,
    );
    assert.throws(
      () =>
        validatePortalExtFrame({
          protocol: B8G_DISPLAY_PROTOCOL_VERSION,
          op: 'clipboard.offer',
          channel: 'display',
          timestamp: NOW,
          changeId: 1,
          kinds: CLIPBOARD_KIND_TEXT,
          heardRemoteChangeId: 0,
        }),
      /channel "command"/,
    );
  });

  it('validates cursor.update and caret.rect frames', () => {
    const cursor = validatePortalExtFrame({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'cursor.update',
      channel: 'display',
      timestamp: NOW,
      width: 1,
      height: 1,
      hotspotX: 0,
      hotspotY: 0,
      rgbaBase64: 'AAAA',
    });
    assert.equal(cursor.op, 'cursor.update');

    const caretUnknown = validatePortalExtFrame({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'caret.rect',
      channel: 'display',
      timestamp: NOW,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    assert.equal(caretUnknown.op, 'caret.rect');

    assert.throws(
      () =>
        validatePortalExtFrame({
          protocol: B8G_DISPLAY_PROTOCOL_VERSION,
          op: 'cursor.update',
          channel: 'display',
          timestamp: NOW,
          width: 1,
          height: 1,
          hotspotX: 0,
          hotspotY: 0,
          rgbaBase64: 'not!base64!',
        }),
      /base64/,
    );
    assert.throws(
      () =>
        validatePortalExtFrame({
          protocol: B8G_DISPLAY_PROTOCOL_VERSION,
          op: 'caret.rect',
          channel: 'display',
          timestamp: NOW,
          x: 10,
          y: 20,
          width: -1,
          height: 16,
        }),
      /non-negative/,
    );
  });

  it('strictly validates link.open schemes', () => {
    for (const url of [
      'http://example.com',
      'https://example.com/path?a=1',
      'sectium://surface/main',
    ]) {
      assert.equal(isAllowedLinkUrl(url), true);
      const validated = validatePortalExtFrame({
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'link.open',
        channel: 'command',
        timestamp: NOW,
        url,
      });
      assert.equal(validated.op, 'link.open');
    }

    for (const badUrl of [
      '',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<script>',
      'ftp://example.com/file',
      'https://',
      'https://example.com/has space',
      'https://example.com/\nnewline',
    ]) {
      assert.equal(isAllowedLinkUrl(badUrl), false, `expected reject: ${badUrl}`);
      assert.throws(() =>
        validatePortalExtFrame({
          protocol: B8G_DISPLAY_PROTOCOL_VERSION,
          op: 'link.open',
          channel: 'command',
          timestamp: NOW,
          url: badUrl,
        }),
      );
    }
  });

  it('validates notification.push and enforces title/text length caps', () => {
    const ok = validatePortalExtFrame({
      protocol: B8G_DISPLAY_PROTOCOL_VERSION,
      op: 'notification.push',
      channel: 'command',
      timestamp: NOW,
      id: 'notif-1',
      appId: 'org.sectium.term',
      title: 't'.repeat(NOTIFICATION_TITLE_MAX_LEN),
      text: 'b'.repeat(NOTIFICATION_TEXT_MAX_LEN),
    });
    assert.equal(ok.op, 'notification.push');

    assert.throws(
      () =>
        validatePortalExtFrame({
          protocol: B8G_DISPLAY_PROTOCOL_VERSION,
          op: 'notification.push',
          channel: 'command',
          timestamp: NOW,
          id: 'notif-2',
          appId: 'org.sectium.term',
          title: 't'.repeat(NOTIFICATION_TITLE_MAX_LEN + 1),
          text: 'ok',
        }),
      /title/,
    );
    assert.throws(
      () =>
        validatePortalExtFrame({
          protocol: B8G_DISPLAY_PROTOCOL_VERSION,
          op: 'notification.push',
          channel: 'command',
          timestamp: NOW,
          id: 'notif-3',
          appId: 'org.sectium.term',
          title: 'ok',
          text: 'b'.repeat(NOTIFICATION_TEXT_MAX_LEN + 1),
        }),
      /text/,
    );
  });

  it('rejects bad protocol, non-object input, and unknown ops', () => {
    assert.throws(() => validatePortalExtFrame(null));
    assert.throws(() => validatePortalExtFrame([]));
    assert.throws(() =>
      validatePortalExtFrame({
        protocol: 'wrong-v0',
        op: 'clipboard.ask',
        channel: 'command',
        timestamp: NOW,
        changeId: 1,
      }),
    );
    assert.throws(() =>
      validatePortalExtFrame({
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'clipboard.blast',
        channel: 'command',
        timestamp: NOW,
      }),
    );
  });
});

describe('ClipboardOfferTracker', () => {
  const makeOffer = (
    changeId: number,
    heardRemoteChangeId: number,
    kinds = CLIPBOARD_KIND_TEXT,
  ): ClipboardOfferFrame => ({
    protocol: B8G_DISPLAY_PROTOCOL_VERSION,
    op: 'clipboard.offer',
    channel: 'command',
    timestamp: NOW,
    changeId,
    kinds,
    heardRemoteChangeId,
  });

  it('enforces stale-change guard against older local and remote change ids', () => {
    const tracker = new ClipboardOfferTracker();

    assert.equal(tracker.recordOffer(makeOffer(5, 0)), true);
    assert.equal(tracker.currentOffer?.changeId, 5);

    // Duplicate or older remote changeId is ignored.
    assert.equal(tracker.recordOffer(makeOffer(5, 0)), false);
    assert.equal(tracker.recordOffer(makeOffer(3, 0)), false);

    // Advance local change id; remote offer that hasn't heard it is ignored.
    assert.equal(tracker.noteLocalChange(10), true);
    assert.equal(tracker.noteLocalChange(9), false);
    assert.equal(tracker.recordOffer(makeOffer(6, 9)), false);
    assert.equal(tracker.currentOffer?.changeId, 5);

    // Remote offer that acknowledges local change 10 is accepted.
    assert.equal(
      tracker.recordOffer(makeOffer(7, 10, CLIPBOARD_KIND_PASSWORD)),
      true,
    );
    assert.equal(tracker.currentOffer?.changeId, 7);
    assert.equal(tracker.currentOffer?.kinds, CLIPBOARD_KIND_PASSWORD);
  });

  it('answers clipboard.ask only once per offer', () => {
    const tracker = new ClipboardOfferTracker();

    // No offer yet.
    assert.equal(tracker.claimAsk(1), false);

    assert.equal(tracker.recordOffer(makeOffer(1, 0)), true);
    assert.equal(tracker.claimAsk(999), false);
    assert.equal(tracker.claimAsk(1), true);
    assert.equal(tracker.claimAsk(1), false);
    assert.equal(tracker.currentOffer?.answered, true);

    // A newer offer resets answer eligibility for the new changeId.
    assert.equal(tracker.recordOffer(makeOffer(2, 0)), true);
    assert.equal(tracker.claimAsk(1), false);
    assert.equal(tracker.claimAsk(2), true);
    assert.equal(tracker.claimAsk(2), false);

    tracker.reset();
    assert.equal(tracker.currentOffer, null);
    assert.equal(tracker.latestLocalChangeId, 0);
  });
});
