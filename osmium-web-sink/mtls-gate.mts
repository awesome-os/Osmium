/**
 * @file osmium-web-sink/mtls-gate.mts
 * @description Zero-dependency `native-mtls` capability-token handshake
 * verifier for `awesome-os/Osmium`.
 *
 * Enforces:
 *   - Timing-safe capability token verification (`node:crypto` `timingSafeEqual`)
 *   - Strict `expectedTriplet` SemVer-Triplet pin check
 *   - Fail-closed scope subset intersection
 *   - No hardcoded secrets
 *
 * Strictly `erasableSyntaxOnly: true` & zero npm dependencies.
 */
import { timingSafeEqual } from 'node:crypto';
import type { DisplayCapabilityScope } from './index.mts';

export interface MtlsGateConfig {
  readonly expectedToken: string;
  readonly expectedTriplet: string;
  readonly allowedScopes: readonly DisplayCapabilityScope[];
}

export interface MtlsHandshakeRequest {
  readonly token?: unknown;
  readonly triplet?: unknown;
  readonly requestedScopes?: unknown;
}

export type MtlsHandshakeResult =
  | {
      readonly ok: true;
      readonly profile: 'native-mtls';
      readonly grantedScopes: readonly DisplayCapabilityScope[];
      readonly triplet: string;
      readonly isHardwareCodec: false;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'gate-misconfigured-token'
        | 'gate-misconfigured-triplet'
        | 'missing-token'
        | 'invalid-token'
        | 'triplet-pin-mismatch'
        | 'invalid-scopes'
        | 'empty-scope-intersection';
    };

function safeTokenEqual(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (expectedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Verify a `native-mtls` capability-token handshake. Fails closed on any
 * missing/misconfigured secret, token mismatch, triplet pin mismatch, or empty
 * scope intersection.
 */
export function verifyMtlsHandshake(
  config: MtlsGateConfig,
  request: MtlsHandshakeRequest,
): MtlsHandshakeResult {
  if (typeof config.expectedToken !== 'string' || config.expectedToken.length === 0) {
    return { ok: false, reason: 'gate-misconfigured-token' };
  }
  if (typeof config.expectedTriplet !== 'string' || config.expectedTriplet.length === 0) {
    return { ok: false, reason: 'gate-misconfigured-triplet' };
  }
  if (typeof request.token !== 'string' || request.token.length === 0) {
    return { ok: false, reason: 'missing-token' };
  }
  if (!safeTokenEqual(request.token, config.expectedToken)) {
    return { ok: false, reason: 'invalid-token' };
  }
  if (typeof request.triplet !== 'string' || request.triplet !== config.expectedTriplet) {
    return { ok: false, reason: 'triplet-pin-mismatch' };
  }
  if (!Array.isArray(request.requestedScopes)) {
    return { ok: false, reason: 'invalid-scopes' };
  }

  const allowedSet = new Set<DisplayCapabilityScope>(config.allowedScopes);
  const granted: DisplayCapabilityScope[] = [];
  const seen = new Set<DisplayCapabilityScope>();

  for (const rawScope of request.requestedScopes) {
    if (typeof rawScope !== 'string') {
      continue;
    }
    const scope = rawScope as DisplayCapabilityScope;
    if (allowedSet.has(scope) && !seen.has(scope)) {
      seen.add(scope);
      granted.push(scope);
    }
  }

  if (granted.length === 0) {
    return { ok: false, reason: 'empty-scope-intersection' };
  }

  return {
    ok: true,
    profile: 'native-mtls',
    grantedScopes: granted,
    triplet: config.expectedTriplet,
    isHardwareCodec: false,
  };
}
