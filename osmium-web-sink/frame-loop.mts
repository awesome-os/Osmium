/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * @file osmium-web-sink/frame-loop.mts
 * @description Zero-dependency binary frame envelope bridging `UGDF` / `ivshmem`
 * to browser WebCodecs (`VideoDecoder` / `EncodedVideoChunkInit`) over
 * WebSocket or WebRTC DataChannel.
 *
 * Header layout (40 bytes, little-endian):
 *   0..3:   magic           (0x4D534F46 / 'FOSM')
 *   4:      version         (1)
 *   5:      codec           (0=rgba, 1=h264, 2=hevc, 3=av1)
 *   6:      flags           (bit0=keyframe, bit1=hwEncoded)
 *   7:      reserved        (0)
 *   8..11:  capabilityEpoch (uint32)
 *   12..15: seq             (uint32)
 *   16..23: ptsUs           (uint64 BigInt)
 *   24..27: width           (uint32)
 *   28..31: height          (uint32)
 *   32..35: payloadBytes    (uint32)
 *   36..39: headerCrcHint   (uint32 XOR integrity tag)
 *
 * Strictly zero npm dependencies, zero `node:*` imports, `erasableSyntaxOnly: true`.
 */

export const B8G_OSMIUM_FRAME_MAGIC = 0x4d534f46;
export const B8G_OSMIUM_FRAME_VERSION = 1;
export const B8G_OSMIUM_FRAME_HEADER_BYTES = 40;

export const FRAME_FLAG_KEYFRAME = 0x01;
export const FRAME_FLAG_HW_ENCODED = 0x02;

export type OsmiumFrameCodec = 'rgba' | 'h264' | 'hevc' | 'av1';

const CODEC_TO_CODE: Readonly<Record<OsmiumFrameCodec, number>> = {
  rgba: 0,
  h264: 1,
  hevc: 2,
  av1: 3,
};

const CODE_TO_CODEC: readonly OsmiumFrameCodec[] = ['rgba', 'h264', 'hevc', 'av1'];

export interface OsmiumFramePacketInput {
  readonly codec: OsmiumFrameCodec;
  readonly isKeyframe: boolean;
  readonly isHardwareEncoded: boolean;
  readonly capabilityEpoch: number;
  readonly seq: number;
  readonly ptsUs: bigint | number;
  readonly width: number;
  readonly height: number;
  readonly payload: Uint8Array;
}

export interface OsmiumFramePacket {
  readonly codec: OsmiumFrameCodec;
  readonly isKeyframe: boolean;
  readonly isHardwareEncoded: boolean;
  readonly capabilityEpoch: number;
  readonly seq: number;
  readonly ptsUs: bigint;
  readonly width: number;
  readonly height: number;
  readonly payload: Uint8Array;
}

export interface WebCodecsChunkInitLike {
  readonly type: 'key' | 'delta';
  readonly timestamp: number;
  readonly data: Uint8Array;
}

function headerTag(view: DataView): number {
  let acc = 0x811c9dc5;
  for (let i = 0; i < 36; i += 4) {
    acc ^= view.getUint32(i, true);
    acc = Math.imul(acc, 0x01000193) >>> 0;
  }
  return acc >>> 0;
}

export function encodeOsmiumFrame(input: OsmiumFramePacketInput): Uint8Array {
  const codecCode = CODEC_TO_CODE[input.codec];
  if (codecCode === undefined) {
    throw new Error(`Unsupported codec: ${String(input.codec)}`);
  }
  if (input.width <= 0 || input.height <= 0) {
    throw new Error(`Invalid frame dimensions: ${input.width}x${input.height}`);
  }
  const out = new Uint8Array(B8G_OSMIUM_FRAME_HEADER_BYTES + input.payload.byteLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  let flags = 0;
  if (input.isKeyframe) flags |= FRAME_FLAG_KEYFRAME;
  if (input.isHardwareEncoded) flags |= FRAME_FLAG_HW_ENCODED;

  view.setUint32(0, B8G_OSMIUM_FRAME_MAGIC, true);
  view.setUint8(4, B8G_OSMIUM_FRAME_VERSION);
  view.setUint8(5, codecCode);
  view.setUint8(6, flags);
  view.setUint8(7, 0);
  view.setUint32(8, input.capabilityEpoch >>> 0, true);
  view.setUint32(12, input.seq >>> 0, true);
  view.setBigUint64(16, BigInt(input.ptsUs), true);
  view.setUint32(24, input.width >>> 0, true);
  view.setUint32(28, input.height >>> 0, true);
  view.setUint32(32, input.payload.byteLength >>> 0, true);
  view.setUint32(36, headerTag(view), true);
  out.set(input.payload, B8G_OSMIUM_FRAME_HEADER_BYTES);
  return out;
}

export function decodeOsmiumFrame(
  raw: Uint8Array,
  expectedEpoch?: number,
): OsmiumFramePacket {
  if (raw.byteLength < B8G_OSMIUM_FRAME_HEADER_BYTES) {
    throw new Error(`Frame packet truncated: ${raw.byteLength} < ${B8G_OSMIUM_FRAME_HEADER_BYTES}`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== B8G_OSMIUM_FRAME_MAGIC) {
    throw new Error(`Invalid frame magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint8(4);
  if (version !== B8G_OSMIUM_FRAME_VERSION) {
    throw new Error(`Unsupported frame version: ${version}`);
  }
  const expectedTag = headerTag(view);
  const actualTag = view.getUint32(36, true);
  if (expectedTag !== actualTag) {
    throw new Error(`Frame header integrity mismatch: expected 0x${expectedTag.toString(16)}, got 0x${actualTag.toString(16)}`);
  }
  const codecCode = view.getUint8(5);
  const codec = CODE_TO_CODEC[codecCode];
  if (!codec) {
    throw new Error(`Unknown frame codec code: ${codecCode}`);
  }
  const flags = view.getUint8(6);
  const capabilityEpoch = view.getUint32(8, true);
  if (expectedEpoch !== undefined && capabilityEpoch !== (expectedEpoch >>> 0)) {
    throw new Error(`Stale capability epoch: expected ${expectedEpoch}, got ${capabilityEpoch}`);
  }
  const payloadBytes = view.getUint32(32, true);
  if (raw.byteLength !== B8G_OSMIUM_FRAME_HEADER_BYTES + payloadBytes) {
    throw new Error(`Payload length mismatch: header=${payloadBytes}, actual=${raw.byteLength - B8G_OSMIUM_FRAME_HEADER_BYTES}`);
  }
  return {
    codec,
    isKeyframe: (flags & FRAME_FLAG_KEYFRAME) !== 0,
    isHardwareEncoded: (flags & FRAME_FLAG_HW_ENCODED) !== 0,
    capabilityEpoch,
    seq: view.getUint32(12, true),
    ptsUs: view.getBigUint64(16, true),
    width: view.getUint32(24, true),
    height: view.getUint32(28, true),
    payload: raw.subarray(B8G_OSMIUM_FRAME_HEADER_BYTES),
  };
}

export function toWebCodecsChunkInit(packet: OsmiumFramePacket): WebCodecsChunkInitLike {
  if (packet.codec === 'rgba') {
    throw new Error('Cannot wrap raw RGBA frame as EncodedVideoChunkInit');
  }
  return {
    type: packet.isKeyframe ? 'key' : 'delta',
    timestamp: Number(packet.ptsUs),
    data: packet.payload,
  };
}
