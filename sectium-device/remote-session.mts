/**
 * @file sectium-device/remote-session.mts
 * @description Zero-dependency remote display session wiring together:
 * - `InputRouter` & `hidEventToSectiumInput` from `../osmium-input/index.mts`
 * - `ClipboardOfferTracker` & `validatePortalExtFrame` from `./display-portal-ext.mts`
 * - Optional structural `FramePacerLike` (matches `awesome-os/UGDF`'s `FrameCreditPacer`
 *   without introducing a circular dependency)
 *
 * Uses only erasable TypeScript syntax (`erasableSyntaxOnly: true`) and zero
 * `node:*` imports so it runs identically in browsers, workers, and Node.
 */
import {
  InputRouter,
  hidEventToSectiumInput,
  type HidEvent,
  type InputHitTester,
  type RoutedInputEvent,
  type SectiumInputEvent,
} from '../osmium-input/index.mts';
import {
  ClipboardOfferTracker,
  validatePortalExtFrame,
  type PortalExtWireFrame,
} from './display-portal-ext.mts';

/**
 * Structural interface matching `awesome-os/UGDF`'s `FrameCreditPacer`.
 */
export interface FramePacerLike {
  canSendFrame(): boolean;
  sendFrame(id: number, sentAtUs: number): void;
  ackFrame(id: number, decodeUs: number): void;
  inFlightCount(): number;
}

export interface RemoteDisplaySessionOptions {
  initialGeometryGen?: number;
  hitTester?: InputHitTester;
  pacer?: FramePacerLike;
  inputRouter?: InputRouter;
  clipboardTracker?: ClipboardOfferTracker;
}

export interface HandleHidInputResult {
  routed: RoutedInputEvent;
  sectiumInput: SectiumInputEvent | null;
}

export type PortalExtAction =
  | 'offer-accepted'
  | 'offer-ignored'
  | 'ask-claimed'
  | 'ask-ignored'
  | 'passthrough'
  | 'invalid';

export interface HandlePortalExtResult {
  ok: boolean;
  action: PortalExtAction;
  reason?: string;
  frame?: PortalExtWireFrame;
}

export interface RemoteDisplaySession {
  readonly inputRouter: InputRouter;
  readonly clipboardTracker: ClipboardOfferTracker;
  setGeometryGen(gen: number): void;
  getGeometryGen(): number;
  handleHidInput(event: HidEvent): HandleHidInputResult;
  handlePortalExt(frame: unknown): HandlePortalExtResult;
  tryDispatchFrame(frameId: number, sentAtUs: number): boolean;
  ackFrame(frameId: number, decodeUs: number): void;
  inFlightCount(): number;
}

export function createRemoteDisplaySession(
  opts: RemoteDisplaySessionOptions = {},
): RemoteDisplaySession {
  const inputRouter = opts.inputRouter ?? new InputRouter();
  const clipboardTracker = opts.clipboardTracker ?? new ClipboardOfferTracker();
  const hitTester = opts.hitTester;
  const pacer = opts.pacer;

  if (opts.initialGeometryGen !== undefined) {
    inputRouter.setGeometryGen(opts.initialGeometryGen);
  }

  return {
    inputRouter,
    clipboardTracker,

    setGeometryGen(gen: number): void {
      inputRouter.setGeometryGen(gen);
    },

    getGeometryGen(): number {
      return inputRouter.getGeometryGen();
    },

    handleHidInput(event: HidEvent): HandleHidInputResult {
      const routed = inputRouter.route(event, hitTester);
      if (routed.dropped) {
        return { routed, sectiumInput: null };
      }
      return {
        routed,
        sectiumInput: hidEventToSectiumInput(event),
      };
    },

    handlePortalExt(frame: unknown): HandlePortalExtResult {
      let validated: PortalExtWireFrame;
      try {
        validated = validatePortalExtFrame(frame);
      } catch (err) {
        return {
          ok: false,
          action: 'invalid',
          reason: err instanceof Error ? err.message : String(err),
        };
      }

      if (validated.op === 'clipboard.offer') {
        const accepted = clipboardTracker.recordOffer(validated);
        if (accepted) {
          return { ok: true, action: 'offer-accepted', frame: validated };
        }
        return {
          ok: true,
          action: 'offer-ignored',
          reason: 'stale-or-duplicate-offer',
          frame: validated,
        };
      }

      if (validated.op === 'clipboard.ask') {
        const claimed = clipboardTracker.claimAsk(validated.changeId);
        if (claimed) {
          return { ok: true, action: 'ask-claimed', frame: validated };
        }
        return {
          ok: true,
          action: 'ask-ignored',
          reason: 'no-matching-or-already-answered-offer',
          frame: validated,
        };
      }

      return { ok: true, action: 'passthrough', frame: validated };
    },

    tryDispatchFrame(frameId: number, sentAtUs: number): boolean {
      if (!pacer) {
        return true;
      }
      if (!pacer.canSendFrame()) {
        return false;
      }
      pacer.sendFrame(frameId, sentAtUs);
      return true;
    },

    ackFrame(frameId: number, decodeUs: number): void {
      if (!pacer) {
        return;
      }
      pacer.ackFrame(frameId, decodeUs);
    },

    inFlightCount(): number {
      return pacer ? pacer.inFlightCount() : 0;
    },
  };
}
