/**
 * @file sections/osmium-input/index.mts
 * @description UGDF / 1.0 `MODE 0x05` (`HID_KEYMAP`) — Fixed 16-byte tagged
 * spatial input events, global shortcut registry, and multi-actor focus router.
 *
 * Independent section: communicates with layout/slab layers strictly through
 * the minimal `InputHitTester` interface.
 */

export const HID_EVENT_BYTES = 16;

export const HidEventKind = {
  KEY_DOWN: 1,
  KEY_UP: 2,
  POINTER_MOVE: 3,
  POINTER_DOWN: 4,
  POINTER_UP: 5,
  POINTER_WHEEL: 6,
  MULTI_TOUCH: 7,
  GAMEPAD: 8,
  VSYNC_PHASE: 9,
} as const;

export type HidEventKindValue = (typeof HidEventKind)[keyof typeof HidEventKind];

export const HidModifier = {
  NONE: 0,
  CTRL: 1 << 0,
  ALT: 1 << 1,
  SHIFT: 1 << 2,
  META: 1 << 3,
} as const;

export const ScrollPhase = {
  WHEEL: 0,
  BEGIN: 1,
  CHANGE: 2,
  END: 4,
  CANCEL: 128,
} as const;

export type ScrollPhaseValue = (typeof ScrollPhase)[keyof typeof ScrollPhase];

export const SectiumInputKind = {
  POINTER_MOVE: 0,
  POINTER_DOWN: 1,
  POINTER_UP: 2,
  WHEEL: 3,
  KEY_DOWN: 4,
  KEY_UP: 5,
  CHAR: 6,
} as const;

export type SectiumInputKindValue =
  (typeof SectiumInputKind)[keyof typeof SectiumInputKind];

export interface SectiumInputEvent {
  kind: SectiumInputKindValue;
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  button: number;
  keyCode: number;
  modifiers: number;
  unicodeChar: number;
}

export interface HidEvent {
  kind: HidEventKindValue;
  headId: number;
  modifiers: number;
  code: number;   // USB HID keycode, mouse button, or touch id
  x: number;      // i32 pointer x or delta
  y: number;      // i32 pointer y or delta
  actorId?: bigint;
  geometryGen?: number;
  scrollPhase?: ScrollPhaseValue;
}

export interface InputHitTarget {
  elementId: number;
  surfaceSlot: number;
  actorId: bigint;
  localX: number;
  localY: number;
}

export interface InputHitTester {
  hitTest(headId: number, x: number, y: number): InputHitTarget | null;
}

export interface RoutedInputEvent {
  event: HidEvent;
  shortcutMatched: boolean;
  target: InputHitTarget | null;
  focusedElementId: number | null;
  dropped?: boolean;
  reason?: 'stale-geometry';
}

export function hidEventToSectiumInput(event: HidEvent): SectiumInputEvent | null {
  const modifiers = event.modifiers >>> 0;
  switch (event.kind) {
    case HidEventKind.POINTER_MOVE:
      return {
        kind: SectiumInputKind.POINTER_MOVE,
        x: event.x,
        y: event.y,
        deltaX: 0,
        deltaY: 0,
        button: 0,
        keyCode: 0,
        modifiers,
        unicodeChar: 0,
      };
    case HidEventKind.POINTER_DOWN:
      return {
        kind: SectiumInputKind.POINTER_DOWN,
        x: event.x,
        y: event.y,
        deltaX: 0,
        deltaY: 0,
        button: event.code >>> 0,
        keyCode: 0,
        modifiers,
        unicodeChar: 0,
      };
    case HidEventKind.POINTER_UP:
      return {
        kind: SectiumInputKind.POINTER_UP,
        x: event.x,
        y: event.y,
        deltaX: 0,
        deltaY: 0,
        button: event.code >>> 0,
        keyCode: 0,
        modifiers,
        unicodeChar: 0,
      };
    case HidEventKind.POINTER_WHEEL:
      return {
        kind: SectiumInputKind.WHEEL,
        x: 0,
        y: 0,
        deltaX: event.x,
        deltaY: event.y,
        button: 0,
        keyCode: 0,
        modifiers,
        unicodeChar: 0,
      };
    case HidEventKind.KEY_DOWN:
      return {
        kind: SectiumInputKind.KEY_DOWN,
        x: 0,
        y: 0,
        deltaX: 0,
        deltaY: 0,
        button: 0,
        keyCode: event.code >>> 0,
        modifiers,
        unicodeChar: 0,
      };
    case HidEventKind.KEY_UP:
      return {
        kind: SectiumInputKind.KEY_UP,
        x: 0,
        y: 0,
        deltaX: 0,
        deltaY: 0,
        button: 0,
        keyCode: event.code >>> 0,
        modifiers,
        unicodeChar: 0,
      };
    default:
      return null;
  }
}

export function encodeHidEvent(
  ev: HidEvent,
  target: Uint8Array = new Uint8Array(HID_EVENT_BYTES),
  offset = 0,
): Uint8Array {
  if (target.byteLength - offset < HID_EVENT_BYTES) {
    throw new Error('Target buffer too small for 16-byte HID event');
  }
  const view = new DataView(target.buffer, target.byteOffset + offset, HID_EVENT_BYTES);
  view.setUint8(0, ev.kind);
  view.setUint8(1, ev.headId & 0xff);
  view.setUint16(2, ev.modifiers & 0xffff, true);
  view.setUint32(4, ev.code >>> 0, true);
  view.setInt32(8, ev.x | 0, true);
  view.setInt32(12, ev.y | 0, true);
  return target;
}

export function decodeHidEvent(source: Uint8Array, offset = 0): HidEvent {
  if (source.byteLength - offset < HID_EVENT_BYTES) {
    throw new Error('Source buffer too small for 16-byte HID event');
  }
  const view = new DataView(source.buffer, source.byteOffset + offset, HID_EVENT_BYTES);
  return {
    kind: view.getUint8(0) as HidEventKindValue,
    headId: view.getUint8(1),
    modifiers: view.getUint16(2, true),
    code: view.getUint32(4, true),
    x: view.getInt32(8, true),
    y: view.getInt32(12, true),
  };
}

export function parseShortcutCombo(combo: string): { modifiers: number; key: string } {
  let modifiers = HidModifier.NONE;
  let key = '';
  for (const part of combo.split('+').map((p) => p.trim()).filter(Boolean)) {
    const lower = part.toLowerCase();
    if (lower === 'ctrl' || lower === 'control') modifiers |= HidModifier.CTRL;
    else if (lower === 'alt' || lower === 'option') modifiers |= HidModifier.ALT;
    else if (lower === 'shift') modifiers |= HidModifier.SHIFT;
    else if (lower === 'meta' || lower === 'super' || lower === 'cmd' || lower === 'win') {
      modifiers |= HidModifier.META;
    } else {
      key = lower;
    }
  }
  if (!key) {
    throw new Error(`Invalid shortcut combo "${combo}": missing key`);
  }
  return { modifiers, key };
}

/** Simple ASCII / named keycode mapper for shortcuts */
export function keyNameToHidCode(key: string): number {
  const lower = key.toLowerCase();
  if (lower === 'space') return 0x2c;
  if (lower === 'enter' || lower === 'return') return 0x28;
  if (lower === 'escape' || lower === 'esc') return 0x29;
  if (lower === 'tab') return 0x2b;
  if (lower.length === 1) return lower.charCodeAt(0);
  let hash = 0x100;
  for (let i = 0; i < lower.length; i++) {
    hash = ((hash * 31) + lower.charCodeAt(i)) & 0xffff;
  }
  return hash;
}

export class ShortcutRegistry {
  readonly #bindings = new Map<string, () => void>();

  register(combo: string, handler: () => void): () => void {
    const parsed = parseShortcutCombo(combo);
    const key = `${parsed.modifiers}:${keyNameToHidCode(parsed.key)}`;
    this.#bindings.set(key, handler);
    return () => {
      if (this.#bindings.get(key) === handler) {
        this.#bindings.delete(key);
      }
    };
  }

  dispatch(modifiers: number, code: number): boolean {
    const key = `${modifiers}:${code >>> 0}`;
    const handler = this.#bindings.get(key);
    if (!handler) return false;
    handler();
    return true;
  }
}

export class InputRouter {
  readonly shortcuts = new ShortcutRegistry();
  readonly #focusByActor = new Map<bigint, number>();
  #cursorX = 0;
  #cursorY = 0;
  #cursorHeadId = 0;
  #geometryGen = 0;

  getGeometryGen(): number {
    return this.#geometryGen;
  }

  setGeometryGen(gen: number): void {
    this.#geometryGen = gen;
  }

  getCursor(): { headId: number; x: number; y: number } {
    return { headId: this.#cursorHeadId, x: this.#cursorX, y: this.#cursorY };
  }

  getFocusedElement(actorId: bigint = 1n): number | null {
    return this.#focusByActor.get(actorId) ?? null;
  }

  setFocusedElement(elementId: number | null, actorId: bigint = 1n): void {
    if (elementId === null) {
      this.#focusByActor.delete(actorId);
    } else {
      this.#focusByActor.set(actorId, elementId);
    }
  }

  route(event: HidEvent, hitTester?: InputHitTester): RoutedInputEvent {
    const actorId = event.actorId ?? 1n;
    const isStaleGeometry =
      event.geometryGen !== undefined && event.geometryGen !== this.#geometryGen;
    if (
      isStaleGeometry &&
      (event.kind === HidEventKind.POINTER_DOWN ||
        event.kind === HidEventKind.POINTER_MOVE ||
        event.kind === HidEventKind.POINTER_WHEEL)
    ) {
      return {
        event,
        shortcutMatched: false,
        target: null,
        focusedElementId: this.getFocusedElement(actorId),
        dropped: true,
        reason: 'stale-geometry',
      };
    }

    let shortcutMatched = false;
    let target: InputHitTarget | null = null;

    if (event.kind === HidEventKind.KEY_DOWN) {
      shortcutMatched = this.shortcuts.dispatch(event.modifiers, event.code);
    } else if (
      event.kind === HidEventKind.POINTER_MOVE ||
      event.kind === HidEventKind.POINTER_DOWN ||
      event.kind === HidEventKind.POINTER_UP ||
      event.kind === HidEventKind.POINTER_WHEEL
    ) {
      this.#cursorHeadId = event.headId;
      this.#cursorX = event.x;
      this.#cursorY = event.y;
      if (hitTester) {
        target = hitTester.hitTest(event.headId, event.x, event.y);
      }
      if (event.kind === HidEventKind.POINTER_DOWN && target) {
        this.#focusByActor.set(actorId, target.elementId);
      }
    }

    return {
      event,
      shortcutMatched,
      target,
      focusedElementId: this.getFocusedElement(actorId),
    };
  }
}
