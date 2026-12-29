/**
 * @file sections/sectium-device/display-portal-ext.mts
 * @description Zero-dependency companion module extending `b8g-display-v1` with
 * Omaportal `PORTAL2` desktop polish operations:
 * - Lazy clipboard promises (`clipboard.offer`, `clipboard.ask`, `clipboard.give`)
 * - Desktop polish frames (`cursor.update`, `caret.rect`, `link.open`, `notification.push`)
 * - `ClipboardOfferTracker` stale-change & single-answer guard
 * - Pure wire-frame validator `validatePortalExtFrame`
 *
 * Uses only erasable TypeScript syntax (`erasableSyntaxOnly: true`) and zero
 * `node:*` imports so it runs identically in browsers, workers, and Node.
 */
import {
  B8G_DISPLAY_PROTOCOL_VERSION,
  type DisplayWireFrameBase,
} from './display-protocol.mts';

export const CLIPBOARD_KIND_NONE = 0 as const;
export const CLIPBOARD_KIND_TEXT = 1 << 0;
export const CLIPBOARD_KIND_IMAGE = 1 << 1;
export const CLIPBOARD_KIND_PASSWORD = 1 << 2;
export const CLIPBOARD_KIND_ALL_MASK =
  CLIPBOARD_KIND_TEXT | CLIPBOARD_KIND_IMAGE | CLIPBOARD_KIND_PASSWORD;

export const NOTIFICATION_TITLE_MAX_LEN = 200 as const;
export const NOTIFICATION_TEXT_MAX_LEN = 1000 as const;

export const ALLOWED_LINK_SCHEMES = [
  'http://',
  'https://',
  'sectium://',
] as const;

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export interface ClipboardOfferFrame extends DisplayWireFrameBase {
  op: 'clipboard.offer';
  channel: 'command';
  changeId: number;
  kinds: number;
  heardRemoteChangeId: number;
}

export interface ClipboardAskFrame extends DisplayWireFrameBase {
  op: 'clipboard.ask';
  channel: 'command';
  changeId: number;
}

export interface ClipboardGiveFrame extends DisplayWireFrameBase {
  op: 'clipboard.give';
  channel: 'command';
  changeId: number;
  transferId: number;
}

export interface CursorUpdateFrame extends DisplayWireFrameBase {
  op: 'cursor.update';
  channel: 'display';
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
  rgbaBase64: string;
}

export interface CaretRectFrame extends DisplayWireFrameBase {
  op: 'caret.rect';
  channel: 'display';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LinkOpenFrame extends DisplayWireFrameBase {
  op: 'link.open';
  channel: 'command';
  url: string;
}

export interface NotificationPushFrame extends DisplayWireFrameBase {
  op: 'notification.push';
  channel: 'command';
  id: string;
  appId: string;
  title: string;
  text: string;
}

export type PortalExtWireFrame =
  | ClipboardOfferFrame
  | ClipboardAskFrame
  | ClipboardGiveFrame
  | CursorUpdateFrame
  | CaretRectFrame
  | LinkOpenFrame
  | NotificationPushFrame;

export interface ClipboardOfferState {
  changeId: number;
  kinds: number;
  heardRemoteChangeId: number;
  answered: boolean;
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `Invalid portal ext frame: "${field}" must be a non-empty string`,
    );
  }
  return value;
}

function assertFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(
      `Invalid portal ext frame: "${field}" must be a finite number`,
    );
  }
  return value;
}

function assertNonNegativeInt(value: unknown, field: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new Error(
      `Invalid portal ext frame: "${field}" must be a non-negative safe integer`,
    );
  }
  return value;
}

function assertChannel(
  value: unknown,
  expected: 'command' | 'display',
  op: string,
): void {
  if (value !== expected) {
    throw new Error(
      `Invalid portal ext frame: "${op}" requires channel "${expected}", got ${String(value)}`,
    );
  }
}

export function assertValidClipboardKinds(kinds: unknown): number {
  if (
    typeof kinds !== 'number' ||
    !Number.isInteger(kinds) ||
    kinds < CLIPBOARD_KIND_NONE ||
    kinds > CLIPBOARD_KIND_ALL_MASK
  ) {
    throw new Error(
      `Invalid clipboard kinds bitmask: expected integer in [${CLIPBOARD_KIND_NONE}..${CLIPBOARD_KIND_ALL_MASK}], got ${String(kinds)}`,
    );
  }
  return kinds;
}

export function isAllowedLinkUrl(url: string): boolean {
  if (url.length === 0 || /\s/.test(url)) {
    return false;
  }
  // Reject ASCII control characters.
  for (let i = 0; i < url.length; i += 1) {
    const code = url.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }
  const lower = url.toLowerCase();
  for (const scheme of ALLOWED_LINK_SCHEMES) {
    if (lower.startsWith(scheme) && url.length > scheme.length) {
      return true;
    }
  }
  return false;
}

export function assertAllowedLinkUrl(value: unknown): string {
  if (typeof value !== 'string' || !isAllowedLinkUrl(value)) {
    throw new Error(
      `Invalid portal ext frame: "url" must start with one of ${ALLOWED_LINK_SCHEMES.join(', ')}`,
    );
  }
  return value;
}

/**
 * Validates an untrusted object as a `PortalExtWireFrame` and returns the
 * validated frame (throwing a descriptive `Error` on any violation).
 */
export function validatePortalExtFrame(frame: unknown): PortalExtWireFrame {
  if (typeof frame !== 'object' || frame === null || Array.isArray(frame)) {
    throw new Error('Invalid portal ext frame: expected a non-null object');
  }
  const raw = frame as Record<string, unknown>;

  if (raw.protocol !== B8G_DISPLAY_PROTOCOL_VERSION) {
    throw new Error(
      `Invalid portal ext frame: expected protocol "${B8G_DISPLAY_PROTOCOL_VERSION}", got ${String(raw.protocol)}`,
    );
  }
  const timestamp = assertFiniteNumber(raw.timestamp, 'timestamp');
  if (raw.id !== undefined && typeof raw.id !== 'string') {
    throw new Error('Invalid portal ext frame: "id" must be a string when set');
  }

  switch (raw.op) {
    case 'clipboard.offer': {
      assertChannel(raw.channel, 'command', 'clipboard.offer');
      const changeId = assertNonNegativeInt(raw.changeId, 'changeId');
      const kinds = assertValidClipboardKinds(raw.kinds);
      const heardRemoteChangeId = assertNonNegativeInt(
        raw.heardRemoteChangeId,
        'heardRemoteChangeId',
      );
      const out: ClipboardOfferFrame = {
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'clipboard.offer',
        channel: 'command',
        timestamp,
        changeId,
        kinds,
        heardRemoteChangeId,
      };
      if (raw.id !== undefined) out.id = raw.id;
      return out;
    }

    case 'clipboard.ask': {
      assertChannel(raw.channel, 'command', 'clipboard.ask');
      const changeId = assertNonNegativeInt(raw.changeId, 'changeId');
      const out: ClipboardAskFrame = {
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'clipboard.ask',
        channel: 'command',
        timestamp,
        changeId,
      };
      if (raw.id !== undefined) out.id = raw.id;
      return out;
    }

    case 'clipboard.give': {
      assertChannel(raw.channel, 'command', 'clipboard.give');
      const changeId = assertNonNegativeInt(raw.changeId, 'changeId');
      const transferId = assertNonNegativeInt(raw.transferId, 'transferId');
      const out: ClipboardGiveFrame = {
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'clipboard.give',
        channel: 'command',
        timestamp,
        changeId,
        transferId,
      };
      if (raw.id !== undefined) out.id = raw.id;
      return out;
    }

    case 'cursor.update': {
      assertChannel(raw.channel, 'display', 'cursor.update');
      const width = assertNonNegativeInt(raw.width, 'width');
      const height = assertNonNegativeInt(raw.height, 'height');
      const hotspotX = assertNonNegativeInt(raw.hotspotX, 'hotspotX');
      const hotspotY = assertNonNegativeInt(raw.hotspotY, 'hotspotY');
      if (
        typeof raw.rgbaBase64 !== 'string' ||
        raw.rgbaBase64.length % 4 !== 0 ||
        !BASE64_PATTERN.test(raw.rgbaBase64)
      ) {
        throw new Error(
          'Invalid portal ext frame: "rgbaBase64" must be a valid base64 string',
        );
      }
      const out: CursorUpdateFrame = {
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'cursor.update',
        channel: 'display',
        timestamp,
        width,
        height,
        hotspotX,
        hotspotY,
        rgbaBase64: raw.rgbaBase64,
      };
      if (raw.id !== undefined) out.id = raw.id;
      return out;
    }

    case 'caret.rect': {
      assertChannel(raw.channel, 'display', 'caret.rect');
      const x = assertFiniteNumber(raw.x, 'x');
      const y = assertFiniteNumber(raw.y, 'y');
      const width = assertFiniteNumber(raw.width, 'width');
      const height = assertFiniteNumber(raw.height, 'height');
      if (width < 0 || height < 0) {
        throw new Error(
          'Invalid portal ext frame: "caret.rect" width and height must be non-negative',
        );
      }
      const out: CaretRectFrame = {
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'caret.rect',
        channel: 'display',
        timestamp,
        x,
        y,
        width,
        height,
      };
      if (raw.id !== undefined) out.id = raw.id;
      return out;
    }

    case 'link.open': {
      assertChannel(raw.channel, 'command', 'link.open');
      const url = assertAllowedLinkUrl(raw.url);
      const out: LinkOpenFrame = {
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'link.open',
        channel: 'command',
        timestamp,
        url,
      };
      if (raw.id !== undefined) out.id = raw.id;
      return out;
    }

    case 'notification.push': {
      assertChannel(raw.channel, 'command', 'notification.push');
      const id = assertNonEmptyString(raw.id, 'id');
      const appId = assertNonEmptyString(raw.appId, 'appId');
      if (typeof raw.title !== 'string') {
        throw new Error('Invalid portal ext frame: "title" must be a string');
      }
      if (raw.title.length > NOTIFICATION_TITLE_MAX_LEN) {
        throw new Error(
          `Invalid portal ext frame: "title" exceeds max length ${NOTIFICATION_TITLE_MAX_LEN}`,
        );
      }
      if (typeof raw.text !== 'string') {
        throw new Error('Invalid portal ext frame: "text" must be a string');
      }
      if (raw.text.length > NOTIFICATION_TEXT_MAX_LEN) {
        throw new Error(
          `Invalid portal ext frame: "text" exceeds max length ${NOTIFICATION_TEXT_MAX_LEN}`,
        );
      }
      return {
        protocol: B8G_DISPLAY_PROTOCOL_VERSION,
        op: 'notification.push',
        channel: 'command',
        timestamp,
        id,
        appId,
        title: raw.title,
        text: raw.text,
      };
    }

    default:
      throw new Error(
        `Invalid portal ext frame: unknown op "${String(raw.op)}"`,
      );
  }
}

/**
 * Tracks lazy clipboard offers with Omaportal's stale-change guard:
 * - Ignores an incoming `clipboard.offer` if its `changeId` is not newer than
 *   the latest accepted remote offer, or if its `heardRemoteChangeId` lags
 *   behind our latest local clipboard change.
 * - Answers `clipboard.ask` at most once for the current active offer.
 */
export class ClipboardOfferTracker {
  #latestLocalChangeId = 0;
  #currentOffer: ClipboardOfferState | null = null;

  get latestLocalChangeId(): number {
    return this.#latestLocalChangeId;
  }

  get currentOffer(): ClipboardOfferState | null {
    return this.#currentOffer ? { ...this.#currentOffer } : null;
  }

  /**
   * Records a local clipboard change id so subsequent remote offers that have
   * not yet observed it (`heardRemoteChangeId < latestLocalChangeId`) are
   * rejected as stale.
   */
  noteLocalChange(changeId: number): boolean {
    const valid = assertNonNegativeInt(changeId, 'changeId');
    if (valid <= this.#latestLocalChangeId) {
      return false;
    }
    this.#latestLocalChangeId = valid;
    return true;
  }

  /**
   * Evaluates a remote `clipboard.offer`. Returns `true` if accepted as the
   * new active offer, or `false` if ignored as stale/duplicate.
   */
  recordOffer(frame: ClipboardOfferFrame): boolean {
    assertNonNegativeInt(frame.changeId, 'changeId');
    assertValidClipboardKinds(frame.kinds);
    assertNonNegativeInt(frame.heardRemoteChangeId, 'heardRemoteChangeId');

    if (
      this.#currentOffer !== null &&
      frame.changeId <= this.#currentOffer.changeId
    ) {
      return false;
    }
    if (frame.heardRemoteChangeId < this.#latestLocalChangeId) {
      return false;
    }

    this.#currentOffer = {
      changeId: frame.changeId,
      kinds: frame.kinds,
      heardRemoteChangeId: frame.heardRemoteChangeId,
      answered: false,
    };
    return true;
  }

  /**
   * Attempts to claim permission to answer a `clipboard.ask` for `changeId`.
   * Returns `true` exactly once for the current active offer; returns `false`
   * if no offer matches, the offer was superseded, or it was already answered.
   */
  claimAsk(changeId: number): boolean {
    assertNonNegativeInt(changeId, 'changeId');
    if (
      this.#currentOffer === null ||
      this.#currentOffer.changeId !== changeId ||
      this.#currentOffer.answered
    ) {
      return false;
    }
    this.#currentOffer.answered = true;
    return true;
  }

  reset(): void {
    this.#latestLocalChangeId = 0;
    this.#currentOffer = null;
  }
}
