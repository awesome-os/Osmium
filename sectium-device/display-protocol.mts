/**
 * @file sections/sectium-device/display-protocol.mts
 * @description Typed NDJSON wire protocol (`b8g-display-v1`), `ActorStreamHub`
 * Web Streams fan-out, and `<b8g-sectium-wm>` HTML5 Web Component renderer for
 * the Sectium Display & Scriptable Window Manager boundary.
 *
 * Aligns with `sections/sectium-device/protocol.mts`:
 * - `channel: 'display'` carries pure visual surface frames (`surface.damage`,
 *   `surface.rebind`, and visual `actor.bind_stream` attachments).
 * - `channel: 'command'` carries actor registration, 3-bit wake leases,
 *   human <-> agent dialogue, and DevTools/control stream bindings.
 */
import type { SectiumChannelKind } from './protocol.mts';

export const B8G_DISPLAY_PROTOCOL_VERSION = 'b8g-display-v1' as const;

export const DEFAULT_HUMAN_ACTOR_ID = 'human-1' as const;

export const LEASE_NONE = 0 as const;
export const LEASE_AUDIO = 1 << 0;
export const LEASE_NET_PUSH = 1 << 1;
export const LEASE_COMPUTE = 1 << 2;
export const LEASE_ALL_MASK = LEASE_AUDIO | LEASE_NET_PUSH | LEASE_COMPUTE;

export type DisplayActorKind = 'human' | 'agent' | 'worker';

export type DisplayStreamKind = 'surface' | 'avatar' | 'dialog' | 'worker-io';

export type WmDisplayMode = 'tiling-2d' | 'open-world-3d';

const VALID_ACTOR_KINDS = new Set<string>(['human', 'agent', 'worker']);
const VALID_STREAM_KINDS = new Set<string>([
  'surface',
  'avatar',
  'dialog',
  'worker-io',
]);
const VALID_CHANNELS = new Set<string>(['command', 'display']);
const VALID_WM_MODES = new Set<string>(['tiling-2d', 'open-world-3d']);

export interface DamageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WorldPose {
  x: number;
  y: number;
  z: number;
  yaw?: number;
  pitch?: number;
  roll?: number;
  scale?: number;
}

export interface DisplayWireFrameBase {
  protocol: typeof B8G_DISPLAY_PROTOCOL_VERSION;
  channel: SectiumChannelKind;
  timestamp: number;
  id?: string;
}

export interface ActorRegisterFrame extends DisplayWireFrameBase {
  op: 'actor.register';
  channel: 'command';
  actorId: string;
  kind: DisplayActorKind;
  label?: string;
  capabilities?: readonly string[];
}

export interface ActorBindStreamFrame extends DisplayWireFrameBase {
  op: 'actor.bind_stream';
  actorId: string;
  streamKind: DisplayStreamKind;
  streamId: string;
  arenaId?: string;
  metadata?: Record<string, unknown>;
}

export interface SurfaceDamageFrame extends DisplayWireFrameBase {
  op: 'surface.damage';
  channel: 'display';
  surfaceId: string;
  arenaId: string;
  actorId?: string;
  rects: readonly DamageRect[];
  frameSeq?: number;
}

export interface SurfaceLeaseFrame extends DisplayWireFrameBase {
  op: 'surface.lease';
  channel: 'command';
  surfaceId: string;
  actorId?: string;
  leases: number;
}

export interface SurfaceRebindFrame extends DisplayWireFrameBase {
  op: 'surface.rebind';
  channel: 'display';
  surfaceId: string;
  arenaId: string;
  fromMode: WmDisplayMode;
  toMode: WmDisplayMode;
  actorId?: string;
  splitRatio?: number;
  worldPose?: WorldPose;
}

export interface ActorDialogFrame extends DisplayWireFrameBase {
  op: 'actor.dialog';
  channel: 'command';
  fromActorId: string;
  toActorId: string;
  text: string;
  streamId?: string;
  surfaceId?: string;
}

export type DisplayWireFrame =
  | ActorRegisterFrame
  | ActorBindStreamFrame
  | SurfaceDamageFrame
  | SurfaceLeaseFrame
  | SurfaceRebindFrame
  | ActorDialogFrame;

export interface ActorRegistration {
  actorId: string;
  kind: DisplayActorKind;
  label?: string;
  capabilities: string[];
  registeredAt: number;
}

export interface StreamBinding {
  actorId: string;
  streamKind: DisplayStreamKind;
  streamId: string;
  channel: SectiumChannelKind;
  arenaId?: string;
  metadata?: Record<string, unknown>;
  boundAt: number;
}

export interface SurfaceBindingState {
  surfaceId: string;
  arenaId: string;
  actorId: string;
  mode: WmDisplayMode;
  leases: number;
  lastFrameSeq: number;
  updatedAt: number;
}

export interface DisplayStreamFilter {
  channel?: SectiumChannelKind;
  actorId?: string;
}

export interface WmSurfaceDescriptor {
  surfaceId: string;
  arenaId?: string;
  mode?: WmDisplayMode;
  leases?: number;
}

export interface WmElementRenderOptions {
  mode: WmDisplayMode;
  actorId?: string;
  surfaces: readonly (string | WmSurfaceDescriptor)[];
  protocol?: string;
  pipePath?: string;
  leases?: number;
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid display wire frame: "${field}" must be a non-empty string`);
  }
  return value;
}

function assertFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid display wire frame: "${field}" must be a finite number`);
  }
  return value;
}

export function assertValidLeaseMask(leases: unknown): number {
  if (
    typeof leases !== 'number' ||
    !Number.isInteger(leases) ||
    leases < LEASE_NONE ||
    leases > LEASE_ALL_MASK
  ) {
    throw new Error(
      `Invalid wake lease mask: expected 3-bit integer in [${LEASE_NONE}..${LEASE_ALL_MASK}], got ${String(leases)}`,
    );
  }
  return leases;
}

export function defaultChannelForStreamKind(
  streamKind: DisplayStreamKind,
): SectiumChannelKind {
  return streamKind === 'surface' || streamKind === 'avatar'
    ? 'display'
    : 'command';
}

function normalizeRects(rects: unknown): DamageRect[] {
  if (!Array.isArray(rects)) {
    throw new Error('Invalid display wire frame: "rects" must be an array');
  }
  return rects.map((entry, idx) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error(`Invalid display wire frame: rects[${idx}] must be an object`);
    }
    const r = entry as Record<string, unknown>;
    const x = assertFiniteNumber(r.x, `rects[${idx}].x`);
    const y = assertFiniteNumber(r.y, `rects[${idx}].y`);
    const width = assertFiniteNumber(r.width, `rects[${idx}].width`);
    const height = assertFiniteNumber(r.height, `rects[${idx}].height`);
    if (width < 0 || height < 0) {
      throw new Error(
        `Invalid display wire frame: rects[${idx}] width/height must be non-negative`,
      );
    }
    return { x, y, width, height };
  });
}

function normalizeWorldPose(pose: unknown): WorldPose | undefined {
  if (pose === undefined) {
    return undefined;
  }
  if (typeof pose !== 'object' || pose === null) {
    throw new Error('Invalid display wire frame: "worldPose" must be an object');
  }
  const p = pose as Record<string, unknown>;
  const out: WorldPose = {
    x: assertFiniteNumber(p.x, 'worldPose.x'),
    y: assertFiniteNumber(p.y, 'worldPose.y'),
    z: assertFiniteNumber(p.z, 'worldPose.z'),
  };
  if (p.yaw !== undefined) out.yaw = assertFiniteNumber(p.yaw, 'worldPose.yaw');
  if (p.pitch !== undefined) out.pitch = assertFiniteNumber(p.pitch, 'worldPose.pitch');
  if (p.roll !== undefined) out.roll = assertFiniteNumber(p.roll, 'worldPose.roll');
  if (p.scale !== undefined) out.scale = assertFiniteNumber(p.scale, 'worldPose.scale');
  return out;
}

export function buildActorRegisterFrame(input: {
  actorId: string;
  kind: DisplayActorKind;
  label?: string;
  capabilities?: readonly string[];
  id?: string;
  timestamp?: number;
}): ActorRegisterFrame {
  const actorId = assertNonEmptyString(input.actorId, 'actorId');
  if (!VALID_ACTOR_KINDS.has(input.kind)) {
    throw new Error(`Invalid actor kind: "${String(input.kind)}"`);
  }
  const frame: ActorRegisterFrame = {
    protocol: B8G_DISPLAY_PROTOCOL_VERSION,
    op: 'actor.register',
    channel: 'command',
    actorId,
    kind: input.kind,
    timestamp: input.timestamp ?? Date.now(),
  };
  if (input.id !== undefined) frame.id = input.id;
  if (input.label !== undefined) frame.label = input.label;
  if (input.capabilities !== undefined) {
    frame.capabilities = [...input.capabilities];
  }
  return frame;
}

export function buildActorBindStreamFrame(input: {
  actorId: string;
  streamKind: DisplayStreamKind;
  streamId: string;
  channel?: SectiumChannelKind;
  arenaId?: string;
  metadata?: Record<string, unknown>;
  id?: string;
  timestamp?: number;
}): ActorBindStreamFrame {
  const actorId = assertNonEmptyString(input.actorId, 'actorId');
  const streamId = assertNonEmptyString(input.streamId, 'streamId');
  if (!VALID_STREAM_KINDS.has(input.streamKind)) {
    throw new Error(`Invalid stream kind: "${String(input.streamKind)}"`);
  }
  const channel = input.channel ?? defaultChannelForStreamKind(input.streamKind);
  if (!VALID_CHANNELS.has(channel)) {
    throw new Error(`Invalid channel: "${String(channel)}"`);
  }
  const frame: ActorBindStreamFrame = {
    protocol: B8G_DISPLAY_PROTOCOL_VERSION,
    op: 'actor.bind_stream',
    channel,
    actorId,
    streamKind: input.streamKind,
    streamId,
    timestamp: input.timestamp ?? Date.now(),
  };
  if (input.id !== undefined) frame.id = input.id;
  if (input.arenaId !== undefined) {
    frame.arenaId = assertNonEmptyString(input.arenaId, 'arenaId');
  }
  if (input.metadata !== undefined) frame.metadata = { ...input.metadata };
  return frame;
}

export function buildSurfaceDamageFrame(input: {
  surfaceId: string;
  arenaId: string;
  rects: readonly DamageRect[];
  actorId?: string;
  frameSeq?: number;
  id?: string;
  timestamp?: number;
}): SurfaceDamageFrame {
  const surfaceId = assertNonEmptyString(input.surfaceId, 'surfaceId');
  const arenaId = assertNonEmptyString(input.arenaId, 'arenaId');
  const rects = normalizeRects(input.rects);
  const frame: SurfaceDamageFrame = {
    protocol: B8G_DISPLAY_PROTOCOL_VERSION,
    op: 'surface.damage',
    channel: 'display',
    surfaceId,
    arenaId,
    rects,
    timestamp: input.timestamp ?? Date.now(),
  };
  if (input.id !== undefined) frame.id = input.id;
  if (input.actorId !== undefined) {
    frame.actorId = assertNonEmptyString(input.actorId, 'actorId');
  }
  if (input.frameSeq !== undefined) {
    frame.frameSeq = assertFiniteNumber(input.frameSeq, 'frameSeq');
  }
  return frame;
}

export function buildSurfaceLeaseFrame(input: {
  surfaceId: string;
  leases: number;
  actorId?: string;
  id?: string;
  timestamp?: number;
}): SurfaceLeaseFrame {
  const surfaceId = assertNonEmptyString(input.surfaceId, 'surfaceId');
  const leases = assertValidLeaseMask(input.leases);
  const frame: SurfaceLeaseFrame = {
    protocol: B8G_DISPLAY_PROTOCOL_VERSION,
    op: 'surface.lease',
    channel: 'command',
    surfaceId,
    leases,
    timestamp: input.timestamp ?? Date.now(),
  };
  if (input.id !== undefined) frame.id = input.id;
  if (input.actorId !== undefined) {
    frame.actorId = assertNonEmptyString(input.actorId, 'actorId');
  }
  return frame;
}

export function buildSurfaceRebindFrame(input: {
  surfaceId: string;
  arenaId: string;
  fromMode: WmDisplayMode;
  toMode: WmDisplayMode;
  actorId?: string;
  splitRatio?: number;
  worldPose?: WorldPose;
  id?: string;
  timestamp?: number;
}): SurfaceRebindFrame {
  const surfaceId = assertNonEmptyString(input.surfaceId, 'surfaceId');
  const arenaId = assertNonEmptyString(input.arenaId, 'arenaId');
  if (!VALID_WM_MODES.has(input.fromMode)) {
    throw new Error(`Invalid fromMode: "${String(input.fromMode)}"`);
  }
  if (!VALID_WM_MODES.has(input.toMode)) {
    throw new Error(`Invalid toMode: "${String(input.toMode)}"`);
  }
  const frame: SurfaceRebindFrame = {
    protocol: B8G_DISPLAY_PROTOCOL_VERSION,
    op: 'surface.rebind',
    channel: 'display',
    surfaceId,
    arenaId,
    fromMode: input.fromMode,
    toMode: input.toMode,
    timestamp: input.timestamp ?? Date.now(),
  };
  if (input.id !== undefined) frame.id = input.id;
  if (input.actorId !== undefined) {
    frame.actorId = assertNonEmptyString(input.actorId, 'actorId');
  }
  if (input.splitRatio !== undefined) {
    frame.splitRatio = assertFiniteNumber(input.splitRatio, 'splitRatio');
  }
  const worldPose = normalizeWorldPose(input.worldPose);
  if (worldPose !== undefined) frame.worldPose = worldPose;
  return frame;
}

export function buildActorDialogFrame(input: {
  fromActorId: string;
  toActorId: string;
  text: string;
  streamId?: string;
  surfaceId?: string;
  id?: string;
  timestamp?: number;
}): ActorDialogFrame {
  const fromActorId = assertNonEmptyString(input.fromActorId, 'fromActorId');
  const toActorId = assertNonEmptyString(input.toActorId, 'toActorId');
  if (typeof input.text !== 'string') {
    throw new Error('Invalid display wire frame: "text" must be a string');
  }
  const frame: ActorDialogFrame = {
    protocol: B8G_DISPLAY_PROTOCOL_VERSION,
    op: 'actor.dialog',
    channel: 'command',
    fromActorId,
    toActorId,
    text: input.text,
    timestamp: input.timestamp ?? Date.now(),
  };
  if (input.id !== undefined) frame.id = input.id;
  if (input.streamId !== undefined) {
    frame.streamId = assertNonEmptyString(input.streamId, 'streamId');
  }
  if (input.surfaceId !== undefined) {
    frame.surfaceId = assertNonEmptyString(input.surfaceId, 'surfaceId');
  }
  return frame;
}

export function encodeDisplayFrame(frame: DisplayWireFrame): string {
  return `${JSON.stringify(frame)}\n`;
}

export function parseDisplayFrame(line: string): DisplayWireFrame {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    throw new Error('Cannot parse empty NDJSON line');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid display NDJSON JSON payload: ${message}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Invalid display wire frame: expected JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.protocol !== B8G_DISPLAY_PROTOCOL_VERSION) {
    throw new Error(
      `Unsupported display protocol version: "${String(obj.protocol)}" (expected "${B8G_DISPLAY_PROTOCOL_VERSION}")`,
    );
  }
  const timestamp = assertFiniteNumber(obj.timestamp, 'timestamp');
  const id = obj.id !== undefined ? assertNonEmptyString(obj.id, 'id') : undefined;
  const op = obj.op;

  switch (op) {
    case 'actor.register': {
      if (obj.channel !== 'command') {
        throw new Error('actor.register must travel on channel "command"');
      }
      const capabilities =
        obj.capabilities === undefined
          ? undefined
          : Array.isArray(obj.capabilities) &&
              obj.capabilities.every((c) => typeof c === 'string')
            ? (obj.capabilities as string[])
            : (() => {
                throw new Error('actor.register "capabilities" must be string[]');
              })();
      return buildActorRegisterFrame({
        actorId: assertNonEmptyString(obj.actorId, 'actorId'),
        kind: obj.kind as DisplayActorKind,
        label: obj.label !== undefined ? assertNonEmptyString(obj.label, 'label') : undefined,
        capabilities,
        id,
        timestamp,
      });
    }
    case 'actor.bind_stream': {
      if (typeof obj.channel !== 'string' || !VALID_CHANNELS.has(obj.channel)) {
        throw new Error(`actor.bind_stream invalid channel: "${String(obj.channel)}"`);
      }
      const metadata =
        obj.metadata === undefined
          ? undefined
          : typeof obj.metadata === 'object' &&
              obj.metadata !== null &&
              !Array.isArray(obj.metadata)
            ? (obj.metadata as Record<string, unknown>)
            : (() => {
                throw new Error('actor.bind_stream "metadata" must be an object');
              })();
      return buildActorBindStreamFrame({
        actorId: assertNonEmptyString(obj.actorId, 'actorId'),
        streamKind: obj.streamKind as DisplayStreamKind,
        streamId: assertNonEmptyString(obj.streamId, 'streamId'),
        channel: obj.channel as SectiumChannelKind,
        arenaId:
          obj.arenaId !== undefined
            ? assertNonEmptyString(obj.arenaId, 'arenaId')
            : undefined,
        metadata,
        id,
        timestamp,
      });
    }
    case 'surface.damage': {
      if (obj.channel !== 'display') {
        throw new Error('surface.damage must travel on channel "display"');
      }
      return buildSurfaceDamageFrame({
        surfaceId: assertNonEmptyString(obj.surfaceId, 'surfaceId'),
        arenaId: assertNonEmptyString(obj.arenaId, 'arenaId'),
        rects: normalizeRects(obj.rects),
        actorId:
          obj.actorId !== undefined
            ? assertNonEmptyString(obj.actorId, 'actorId')
            : undefined,
        frameSeq:
          obj.frameSeq !== undefined
            ? assertFiniteNumber(obj.frameSeq, 'frameSeq')
            : undefined,
        id,
        timestamp,
      });
    }
    case 'surface.lease': {
      if (obj.channel !== 'command') {
        throw new Error('surface.lease must travel on channel "command"');
      }
      return buildSurfaceLeaseFrame({
        surfaceId: assertNonEmptyString(obj.surfaceId, 'surfaceId'),
        leases: assertValidLeaseMask(obj.leases),
        actorId:
          obj.actorId !== undefined
            ? assertNonEmptyString(obj.actorId, 'actorId')
            : undefined,
        id,
        timestamp,
      });
    }
    case 'surface.rebind': {
      if (obj.channel !== 'display') {
        throw new Error('surface.rebind must travel on channel "display"');
      }
      return buildSurfaceRebindFrame({
        surfaceId: assertNonEmptyString(obj.surfaceId, 'surfaceId'),
        arenaId: assertNonEmptyString(obj.arenaId, 'arenaId'),
        fromMode: obj.fromMode as WmDisplayMode,
        toMode: obj.toMode as WmDisplayMode,
        actorId:
          obj.actorId !== undefined
            ? assertNonEmptyString(obj.actorId, 'actorId')
            : undefined,
        splitRatio:
          obj.splitRatio !== undefined
            ? assertFiniteNumber(obj.splitRatio, 'splitRatio')
            : undefined,
        worldPose: normalizeWorldPose(obj.worldPose),
        id,
        timestamp,
      });
    }
    case 'actor.dialog': {
      if (obj.channel !== 'command') {
        throw new Error('actor.dialog must travel on channel "command"');
      }
      return buildActorDialogFrame({
        fromActorId: assertNonEmptyString(obj.fromActorId, 'fromActorId'),
        toActorId: assertNonEmptyString(obj.toActorId, 'toActorId'),
        text: obj.text as string,
        streamId:
          obj.streamId !== undefined
            ? assertNonEmptyString(obj.streamId, 'streamId')
            : undefined,
        surfaceId:
          obj.surfaceId !== undefined
            ? assertNonEmptyString(obj.surfaceId, 'surfaceId')
            : undefined,
        id,
        timestamp,
      });
    }
    default:
      throw new Error(`Unknown display wire frame op: "${String(op)}"`);
  }
}

export function parseDisplayNdjson(chunk: string): DisplayWireFrame[] {
  const frames: DisplayWireFrame[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    if (rawLine.trim().length === 0) {
      continue;
    }
    frames.push(parseDisplayFrame(rawLine));
  }
  return frames;
}

type FrameListener = (frame: DisplayWireFrame) => void;

function frameMatchesActor(frame: DisplayWireFrame, actorId: string): boolean {
  switch (frame.op) {
    case 'actor.register':
    case 'actor.bind_stream':
      return frame.actorId === actorId;
    case 'surface.damage':
    case 'surface.lease':
    case 'surface.rebind':
      return frame.actorId === actorId;
    case 'actor.dialog':
      return frame.fromActorId === actorId || frame.toActorId === actorId;
  }
}

export class ActorStreamHub {
  readonly defaultHumanActorId: string;
  readonly #actors = new Map<string, ActorRegistration>();
  readonly #bindings = new Map<string, Set<StreamBinding>>();
  readonly #surfaces = new Map<string, SurfaceBindingState>();
  readonly #listeners = new Set<FrameListener>();
  readonly #streamClosers = new Set<() => void>();
  #closed = false;

  constructor(options?: { defaultHumanActorId?: string; defaultHumanLabel?: string }) {
    this.defaultHumanActorId =
      options?.defaultHumanActorId ?? DEFAULT_HUMAN_ACTOR_ID;
    const now = Date.now();
    this.#actors.set(this.defaultHumanActorId, {
      actorId: this.defaultHumanActorId,
      kind: 'human',
      label: options?.defaultHumanLabel ?? 'Primary Human',
      capabilities: ['input', 'focus', 'dialog'],
      registeredAt: now,
    });
    this.#bindings.set(this.defaultHumanActorId, new Set<StreamBinding>());
  }

  get closed(): boolean {
    return this.#closed;
  }

  registerActor(input: {
    actorId: string;
    kind: DisplayActorKind;
    label?: string;
    capabilities?: readonly string[];
    id?: string;
    timestamp?: number;
  }): ActorRegisterFrame {
    const frame = buildActorRegisterFrame(input);
    this.#applyFrame(frame);
    return frame;
  }

  getActor(actorId: string): ActorRegistration | undefined {
    return this.#actors.get(actorId);
  }

  listActors(): ActorRegistration[] {
    return [...this.#actors.values()];
  }

  bindStream(input: {
    actorId?: string;
    streamKind: DisplayStreamKind;
    streamId: string;
    channel?: SectiumChannelKind;
    arenaId?: string;
    metadata?: Record<string, unknown>;
    id?: string;
    timestamp?: number;
  }): ActorBindStreamFrame {
    const actorId = input.actorId ?? this.defaultHumanActorId;
    const frame = buildActorBindStreamFrame({
      actorId,
      streamKind: input.streamKind,
      streamId: input.streamId,
      channel: input.channel,
      arenaId: input.arenaId,
      metadata: input.metadata,
      id: input.id,
      timestamp: input.timestamp,
    });
    this.#applyFrame(frame);
    return frame;
  }

  unbindStream(actorId: string, streamId: string): boolean {
    const set = this.#bindings.get(actorId);
    if (!set) {
      return false;
    }
    for (const binding of set) {
      if (binding.streamId === streamId) {
        set.delete(binding);
        return true;
      }
    }
    return false;
  }

  getBindings(actorId: string): Set<StreamBinding> {
    const existing = this.#bindings.get(actorId);
    return existing ? new Set<StreamBinding>(existing) : new Set<StreamBinding>();
  }

  listBindings(actorId?: string): StreamBinding[] {
    if (actorId !== undefined) {
      return [...(this.#bindings.get(actorId) ?? [])];
    }
    const all: StreamBinding[] = [];
    for (const set of this.#bindings.values()) {
      for (const item of set) {
        all.push(item);
      }
    }
    return all;
  }

  getSurface(surfaceId: string): SurfaceBindingState | undefined {
    return this.#surfaces.get(surfaceId);
  }

  listSurfaces(): SurfaceBindingState[] {
    return [...this.#surfaces.values()];
  }

  emitDamage(input: {
    surfaceId: string;
    arenaId: string;
    rects: readonly DamageRect[];
    actorId?: string;
    frameSeq?: number;
    id?: string;
    timestamp?: number;
  }): SurfaceDamageFrame {
    const actorId =
      input.actorId ??
      this.#surfaces.get(input.surfaceId)?.actorId ??
      this.defaultHumanActorId;
    const frame = buildSurfaceDamageFrame({
      surfaceId: input.surfaceId,
      arenaId: input.arenaId,
      rects: input.rects,
      actorId,
      frameSeq: input.frameSeq,
      id: input.id,
      timestamp: input.timestamp,
    });
    this.#applyFrame(frame);
    return frame;
  }

  setSurfaceLease(input: {
    surfaceId: string;
    leases: number;
    actorId?: string;
    id?: string;
    timestamp?: number;
  }): SurfaceLeaseFrame {
    const actorId =
      input.actorId ??
      this.#surfaces.get(input.surfaceId)?.actorId ??
      this.defaultHumanActorId;
    const frame = buildSurfaceLeaseFrame({
      surfaceId: input.surfaceId,
      leases: input.leases,
      actorId,
      id: input.id,
      timestamp: input.timestamp,
    });
    this.#applyFrame(frame);
    return frame;
  }

  rebindSurface(input: {
    surfaceId: string;
    arenaId: string;
    fromMode: WmDisplayMode;
    toMode: WmDisplayMode;
    actorId?: string;
    splitRatio?: number;
    worldPose?: WorldPose;
    id?: string;
    timestamp?: number;
  }): SurfaceRebindFrame {
    const actorId =
      input.actorId ??
      this.#surfaces.get(input.surfaceId)?.actorId ??
      this.defaultHumanActorId;
    const frame = buildSurfaceRebindFrame({
      surfaceId: input.surfaceId,
      arenaId: input.arenaId,
      fromMode: input.fromMode,
      toMode: input.toMode,
      actorId,
      splitRatio: input.splitRatio,
      worldPose: input.worldPose,
      id: input.id,
      timestamp: input.timestamp,
    });
    this.#applyFrame(frame);
    return frame;
  }

  sendDialog(input: {
    fromActorId?: string;
    toActorId: string;
    text: string;
    streamId?: string;
    surfaceId?: string;
    id?: string;
    timestamp?: number;
  }): ActorDialogFrame {
    const frame = buildActorDialogFrame({
      fromActorId: input.fromActorId ?? this.defaultHumanActorId,
      toActorId: input.toActorId,
      text: input.text,
      streamId: input.streamId,
      surfaceId: input.surfaceId,
      id: input.id,
      timestamp: input.timestamp,
    });
    this.#applyFrame(frame);
    return frame;
  }

  ingestFrame(frame: DisplayWireFrame): DisplayWireFrame {
    this.#applyFrame(frame);
    return frame;
  }

  ingestNdjson(chunk: string): DisplayWireFrame[] {
    const frames = parseDisplayNdjson(chunk);
    for (const frame of frames) {
      this.#applyFrame(frame);
    }
    return frames;
  }

  createDisplayStream(
    filter?: DisplayStreamFilter,
  ): ReadableStream<DisplayWireFrame> {
    let listener: FrameListener | null = null;
    let closer: (() => void) | null = null;

    return new ReadableStream<DisplayWireFrame>({
      start: (controller) => {
        if (this.#closed) {
          controller.close();
          return;
        }
        let streamClosed = false;
        listener = (frame: DisplayWireFrame) => {
          if (streamClosed) {
            return;
          }
          if (filter?.channel !== undefined && frame.channel !== filter.channel) {
            return;
          }
          if (
            filter?.actorId !== undefined &&
            !frameMatchesActor(frame, filter.actorId)
          ) {
            return;
          }
          controller.enqueue(frame);
        };
        closer = () => {
          if (streamClosed) {
            return;
          }
          streamClosed = true;
          if (listener) {
            this.#listeners.delete(listener);
          }
          if (closer) {
            this.#streamClosers.delete(closer);
          }
          try {
            controller.close();
          } catch {
            // Stream was already closed or cancelled by consumer.
          }
        };
        this.#listeners.add(listener);
        this.#streamClosers.add(closer);
      },
      cancel: () => {
        if (listener) {
          this.#listeners.delete(listener);
          listener = null;
        }
        if (closer) {
          this.#streamClosers.delete(closer);
          closer = null;
        }
      },
    });
  }

  close(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    const closers = [...this.#streamClosers];
    this.#streamClosers.clear();
    this.#listeners.clear();
    for (const closeStream of closers) {
      closeStream();
    }
  }

  #applyFrame(frame: DisplayWireFrame): void {
    switch (frame.op) {
      case 'actor.register': {
        this.#actors.set(frame.actorId, {
          actorId: frame.actorId,
          kind: frame.kind,
          label: frame.label,
          capabilities: frame.capabilities ? [...frame.capabilities] : [],
          registeredAt: frame.timestamp,
        });
        if (!this.#bindings.has(frame.actorId)) {
          this.#bindings.set(frame.actorId, new Set<StreamBinding>());
        }
        break;
      }
      case 'actor.bind_stream': {
        if (!this.#actors.has(frame.actorId)) {
          throw new Error(
            `Cannot bind stream "${frame.streamId}": actor "${frame.actorId}" is not registered`,
          );
        }
        let set = this.#bindings.get(frame.actorId);
        if (!set) {
          set = new Set<StreamBinding>();
          this.#bindings.set(frame.actorId, set);
        }
        for (const existing of set) {
          if (existing.streamId === frame.streamId) {
            set.delete(existing);
            break;
          }
        }
        set.add({
          actorId: frame.actorId,
          streamKind: frame.streamKind,
          streamId: frame.streamId,
          channel: frame.channel,
          arenaId: frame.arenaId,
          metadata: frame.metadata ? { ...frame.metadata } : undefined,
          boundAt: frame.timestamp,
        });
        if (frame.streamKind === 'surface') {
          const prev = this.#surfaces.get(frame.streamId);
          this.#surfaces.set(frame.streamId, {
            surfaceId: frame.streamId,
            arenaId: frame.arenaId ?? prev?.arenaId ?? '',
            actorId: frame.actorId,
            mode: prev?.mode ?? 'tiling-2d',
            leases: prev?.leases ?? LEASE_NONE,
            lastFrameSeq: prev?.lastFrameSeq ?? 0,
            updatedAt: frame.timestamp,
          });
        }
        break;
      }
      case 'surface.damage': {
        const prev = this.#surfaces.get(frame.surfaceId);
        this.#surfaces.set(frame.surfaceId, {
          surfaceId: frame.surfaceId,
          arenaId: frame.arenaId,
          actorId: frame.actorId ?? prev?.actorId ?? this.defaultHumanActorId,
          mode: prev?.mode ?? 'tiling-2d',
          leases: prev?.leases ?? LEASE_NONE,
          lastFrameSeq: frame.frameSeq ?? (prev ? prev.lastFrameSeq + 1 : 1),
          updatedAt: frame.timestamp,
        });
        break;
      }
      case 'surface.lease': {
        const prev = this.#surfaces.get(frame.surfaceId);
        this.#surfaces.set(frame.surfaceId, {
          surfaceId: frame.surfaceId,
          arenaId: prev?.arenaId ?? '',
          actorId: frame.actorId ?? prev?.actorId ?? this.defaultHumanActorId,
          mode: prev?.mode ?? 'tiling-2d',
          leases: frame.leases,
          lastFrameSeq: prev?.lastFrameSeq ?? 0,
          updatedAt: frame.timestamp,
        });
        break;
      }
      case 'surface.rebind': {
        const prev = this.#surfaces.get(frame.surfaceId);
        this.#surfaces.set(frame.surfaceId, {
          surfaceId: frame.surfaceId,
          arenaId: frame.arenaId,
          actorId: frame.actorId ?? prev?.actorId ?? this.defaultHumanActorId,
          mode: frame.toMode,
          leases: prev?.leases ?? LEASE_NONE,
          lastFrameSeq: prev?.lastFrameSeq ?? 0,
          updatedAt: frame.timestamp,
        });
        break;
      }
      case 'actor.dialog':
        break;
    }

    for (const listener of [...this.#listeners]) {
      listener(frame);
    }
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function renderWmElementHtml(options: WmElementRenderOptions): string {
  if (!VALID_WM_MODES.has(options.mode)) {
    throw new Error(`Invalid WM display mode: "${String(options.mode)}"`);
  }
  const actorId = options.actorId ?? DEFAULT_HUMAN_ACTOR_ID;
  const surfaceList = options.surfaces.map((entry) =>
    typeof entry === 'string' ? entry : entry.surfaceId,
  );
  const attrs: string[] = [
    `data-mode="${escapeHtmlAttr(options.mode)}"`,
    `data-actor-id="${escapeHtmlAttr(actorId)}"`,
    `data-surfaces="${escapeHtmlAttr(surfaceList.join(','))}"`,
    `data-protocol="${escapeHtmlAttr(options.protocol ?? B8G_DISPLAY_PROTOCOL_VERSION)}"`,
  ];
  if (options.pipePath !== undefined) {
    attrs.push(`data-pipe="${escapeHtmlAttr(options.pipePath)}"`);
  }
  if (options.leases !== undefined) {
    const mask = assertValidLeaseMask(options.leases);
    attrs.push(`data-leases="${mask}"`);
  }
  return `<b8g-sectium-wm ${attrs.join(' ')}></b8g-sectium-wm>`;
}
