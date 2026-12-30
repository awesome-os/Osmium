import assert from 'node:assert/strict';
import test from 'node:test';
import {
  B8G_OSMIUM_FRAME_HEADER_BYTES,
  decodeOsmiumFrame,
  encodeOsmiumFrame,
  toWebCodecsChunkInit,
} from './frame-loop.mts';

test('encodeOsmiumFrame and decodeOsmiumFrame round-trip H.264 packets with WebCodecs chunk init', () => {
  const payload = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1f]);
  const wire = encodeOsmiumFrame({
    codec: 'h264',
    isKeyframe: true,
    isHardwareEncoded: false, // honest default until live NVENC packet bytes are wired
    capabilityEpoch: 42,
    seq: 7,
    ptsUs: 16_666n,
    width: 1920,
    height: 1080,
    payload,
  });

  assert.equal(wire.byteLength, B8G_OSMIUM_FRAME_HEADER_BYTES + payload.byteLength);

  const decoded = decodeOsmiumFrame(wire, 42);
  assert.equal(decoded.codec, 'h264');
  assert.equal(decoded.isKeyframe, true);
  assert.equal(decoded.isHardwareEncoded, false);
  assert.equal(decoded.capabilityEpoch, 42);
  assert.equal(decoded.seq, 7);
  assert.equal(decoded.ptsUs, 16_666n);
  assert.equal(decoded.width, 1920);
  assert.equal(decoded.height, 1080);
  assert.deepEqual(decoded.payload, payload);

  const chunk = toWebCodecsChunkInit(decoded);
  assert.equal(chunk.type, 'key');
  assert.equal(chunk.timestamp, 16_666);
  assert.deepEqual(chunk.data, payload);
});

test('decodeOsmiumFrame rejects stale epoch, corrupted header tag, and truncated payloads', () => {
  const wire = encodeOsmiumFrame({
    codec: 'hevc',
    isKeyframe: false,
    isHardwareEncoded: false,
    capabilityEpoch: 5,
    seq: 1,
    ptsUs: 33_333n,
    width: 1280,
    height: 720,
    payload: new Uint8Array([1, 2, 3, 4]),
  });

  assert.throws(() => decodeOsmiumFrame(wire, 6), /Stale capability epoch/);
  assert.throws(() => decodeOsmiumFrame(wire.subarray(0, 20)), /truncated/);

  const tampered = new Uint8Array(wire);
  tampered[24] ^= 0xff;
  assert.throws(() => decodeOsmiumFrame(tampered), /integrity mismatch/);
});
