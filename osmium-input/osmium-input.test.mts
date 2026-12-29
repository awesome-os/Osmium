import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HID_EVENT_BYTES,
  HidEventKind,
  HidModifier,
  InputRouter,
  ScrollPhase,
  SectiumInputKind,
  decodeHidEvent,
  encodeHidEvent,
  hidEventToSectiumInput,
  keyNameToHidCode,
} from './index.mts';

test('UGDF MODE 0x05 16-byte HID event binary round-trip', () => {
  const bytes = encodeHidEvent({
    kind: HidEventKind.POINTER_DOWN,
    headId: 2,
    modifiers: HidModifier.CTRL | HidModifier.SHIFT,
    code: 1,
    x: 640,
    y: 360,
  });
  assert.equal(bytes.byteLength, HID_EVENT_BYTES);
  const decoded = decodeHidEvent(bytes);
  assert.deepEqual(decoded, {
    kind: HidEventKind.POINTER_DOWN,
    headId: 2,
    modifiers: HidModifier.CTRL | HidModifier.SHIFT,
    code: 1,
    x: 640,
    y: 360,
  });
});

test('InputRouter dispatches global shortcuts and updates multi-actor focus via hitTester', () => {
  const router = new InputRouter();
  let launched = 0;
  router.shortcuts.register('Meta+Space', () => {
    launched++;
  });

  const keyRes = router.route({
    kind: HidEventKind.KEY_DOWN,
    headId: 0,
    modifiers: HidModifier.META,
    code: keyNameToHidCode('Space'),
    x: 0,
    y: 0,
  });
  assert.equal(keyRes.shortcutMatched, true);
  assert.equal(launched, 1);

  const clickRes = router.route(
    {
      kind: HidEventKind.POINTER_DOWN,
      headId: 0,
      modifiers: 0,
      code: 1,
      x: 120,
      y: 80,
      actorId: 2n,
    },
    {
      hitTest: (_headId, x, y) => ({
        elementId: 42,
        surfaceSlot: 3,
        actorId: 2n,
        localX: x - 100,
        localY: y - 50,
      }),
    },
  );
  assert.equal(clickRes.target?.elementId, 42);
  assert.equal(router.getFocusedElement(2n), 42);
  assert.deepEqual(router.getCursor(), { headId: 0, x: 120, y: 80 });
});

test('InputRouter geometryGen gating drops stale down/move/wheel but allows up and matching gen', () => {
  const router = new InputRouter();
  assert.equal(router.getGeometryGen(), 0);
  router.setGeometryGen(5);
  assert.equal(router.getGeometryGen(), 5);

  let hitTestCalls = 0;
  const hitTester = {
    hitTest: (_headId: number, x: number, y: number) => {
      hitTestCalls++;
      return {
        elementId: 99,
        surfaceSlot: 1,
        actorId: 1n,
        localX: x,
        localY: y,
      };
    },
  };

  for (const kind of [
    HidEventKind.POINTER_DOWN,
    HidEventKind.POINTER_MOVE,
    HidEventKind.POINTER_WHEEL,
  ]) {
    const res = router.route(
      {
        kind,
        headId: 1,
        modifiers: 0,
        code: 1,
        x: 50,
        y: 60,
        geometryGen: 4,
      },
      hitTester,
    );
    assert.equal(res.dropped, true);
    assert.equal(res.reason, 'stale-geometry');
    assert.equal(res.target, null);
    assert.equal(res.shortcutMatched, false);
  }
  assert.equal(hitTestCalls, 0);
  assert.deepEqual(router.getCursor(), { headId: 0, x: 0, y: 0 });
  assert.equal(router.getFocusedElement(1n), null);

  // POINTER_UP and KEY_UP must ALWAYS pass even when geometryGen is stale
  const pointerUp = router.route(
    {
      kind: HidEventKind.POINTER_UP,
      headId: 1,
      modifiers: 0,
      code: 1,
      x: 55,
      y: 65,
      geometryGen: 4,
    },
    hitTester,
  );
  assert.equal(pointerUp.dropped, undefined);
  assert.equal(pointerUp.target?.elementId, 99);
  assert.equal(hitTestCalls, 1);

  const keyUp = router.route({
    kind: HidEventKind.KEY_UP,
    headId: 0,
    modifiers: 0,
    code: keyNameToHidCode('a'),
    x: 0,
    y: 0,
    geometryGen: 4,
  });
  assert.equal(keyUp.dropped, undefined);

  // Matching geometryGen routes normally
  const matchingDown = router.route(
    {
      kind: HidEventKind.POINTER_DOWN,
      headId: 1,
      modifiers: 0,
      code: 1,
      x: 70,
      y: 80,
      geometryGen: 5,
    },
    hitTester,
  );
  assert.equal(matchingDown.dropped, undefined);
  assert.equal(matchingDown.target?.elementId, 99);
  assert.equal(router.getFocusedElement(1n), 99);

  // Events without geometryGen remain ungated for backward compatibility
  const ungatedMove = router.route(
    {
      kind: HidEventKind.POINTER_MOVE,
      headId: 1,
      modifiers: 0,
      code: 0,
      x: 75,
      y: 85,
    },
    hitTester,
  );
  assert.equal(ungatedMove.dropped, undefined);
  assert.deepEqual(router.getCursor(), { headId: 1, x: 75, y: 85 });

  // Focus reset remains callable regardless of geometryGen
  router.setFocusedElement(null, 1n);
  assert.equal(router.getFocusedElement(1n), null);
});

test('ScrollPhase matches Omaportal W phase bit values', () => {
  assert.deepEqual(ScrollPhase, {
    WHEEL: 0,
    BEGIN: 1,
    CHANGE: 2,
    END: 4,
    CANCEL: 128,
  });
});

test('hidEventToSectiumInput maps HidEvent kinds to sectium_content_abi.h values', () => {
  assert.deepEqual(SectiumInputKind, {
    POINTER_MOVE: 0,
    POINTER_DOWN: 1,
    POINTER_UP: 2,
    WHEEL: 3,
    KEY_DOWN: 4,
    KEY_UP: 5,
    CHAR: 6,
  });

  assert.deepEqual(
    hidEventToSectiumInput({
      kind: HidEventKind.POINTER_MOVE,
      headId: 0,
      modifiers: HidModifier.SHIFT,
      code: 0,
      x: 120,
      y: 240,
    }),
    {
      kind: SectiumInputKind.POINTER_MOVE,
      x: 120,
      y: 240,
      deltaX: 0,
      deltaY: 0,
      button: 0,
      keyCode: 0,
      modifiers: HidModifier.SHIFT,
      unicodeChar: 0,
    },
  );

  assert.deepEqual(
    hidEventToSectiumInput({
      kind: HidEventKind.POINTER_DOWN,
      headId: 0,
      modifiers: HidModifier.CTRL,
      code: 1,
      x: 10,
      y: 20,
    }),
    {
      kind: SectiumInputKind.POINTER_DOWN,
      x: 10,
      y: 20,
      deltaX: 0,
      deltaY: 0,
      button: 1,
      keyCode: 0,
      modifiers: HidModifier.CTRL,
      unicodeChar: 0,
    },
  );

  assert.deepEqual(
    hidEventToSectiumInput({
      kind: HidEventKind.POINTER_UP,
      headId: 0,
      modifiers: 0,
      code: 2,
      x: 12,
      y: 22,
    }),
    {
      kind: SectiumInputKind.POINTER_UP,
      x: 12,
      y: 22,
      deltaX: 0,
      deltaY: 0,
      button: 2,
      keyCode: 0,
      modifiers: 0,
      unicodeChar: 0,
    },
  );

  assert.deepEqual(
    hidEventToSectiumInput({
      kind: HidEventKind.POINTER_WHEEL,
      headId: 0,
      modifiers: HidModifier.ALT,
      code: 0,
      x: -15,
      y: 120,
      scrollPhase: ScrollPhase.CHANGE,
    }),
    {
      kind: SectiumInputKind.WHEEL,
      x: 0,
      y: 0,
      deltaX: -15,
      deltaY: 120,
      button: 0,
      keyCode: 0,
      modifiers: HidModifier.ALT,
      unicodeChar: 0,
    },
  );

  assert.deepEqual(
    hidEventToSectiumInput({
      kind: HidEventKind.KEY_DOWN,
      headId: 0,
      modifiers: HidModifier.META,
      code: keyNameToHidCode('Enter'),
      x: 0,
      y: 0,
    }),
    {
      kind: SectiumInputKind.KEY_DOWN,
      x: 0,
      y: 0,
      deltaX: 0,
      deltaY: 0,
      button: 0,
      keyCode: 0x28,
      modifiers: HidModifier.META,
      unicodeChar: 0,
    },
  );

  assert.deepEqual(
    hidEventToSectiumInput({
      kind: HidEventKind.KEY_UP,
      headId: 0,
      modifiers: 0,
      code: keyNameToHidCode('Escape'),
      x: 0,
      y: 0,
    }),
    {
      kind: SectiumInputKind.KEY_UP,
      x: 0,
      y: 0,
      deltaX: 0,
      deltaY: 0,
      button: 0,
      keyCode: 0x29,
      modifiers: 0,
      unicodeChar: 0,
    },
  );

  assert.equal(
    hidEventToSectiumInput({
      kind: HidEventKind.VSYNC_PHASE,
      headId: 0,
      modifiers: 0,
      code: 0,
      x: 0,
      y: 0,
    }),
    null,
  );
});
