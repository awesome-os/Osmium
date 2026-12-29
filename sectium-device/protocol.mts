/**
 * @file sections/sectium-device/protocol.mts
 * @description Dual-channel Sectium Host Device boundary contract (`command` vs `display`)
 * and `OsCap` capability bitmask aligned 1:1 with `compositor/include/abi.h`.
 */

export type SectiumChannelKind = 'command' | 'display';

export interface SectiumChannelAttachment {
  attachmentId: string;
  channel: SectiumChannelKind;
  clientName: string;
  attachedAt: number;
  metadata?: Record<string, unknown>;
}

/**
 * Capability bitmasks matching `ABI_CAP_*` in `compositor/include/abi.h`
 * and `OsCap` in `compositor/UNIVERSAL_OS_API.md`.
 */
export const OsCap = {
  PROACTOR_NATIVE_IO: 1n << 0n,
  IPC_FD_PASSING: 1n << 1n,
  PROCESS_JOB_TREE: 1n << 2n,
  OUTPUTS: 1n << 8n,
  OUTPUT_HDR: 1n << 9n,
  LAYER_SHELL: 1n << 10n,
  EXCLUSIVE_ZONE: 1n << 11n,
  INPUT_REGION: 1n << 12n,
  WALLPAPER_LAYER: 1n << 13n,
  FOREIGN_TOPLEVEL: 1n << 14n,
  TOPLEVEL_GEOMETRY: 1n << 15n,
  WORKSPACES: 1n << 16n,
  WINDOW_PREVIEW: 1n << 17n,
  GPU_SURFACE_EXPORT: 1n << 18n,
  GLOBAL_SHORTCUTS: 1n << 19n,
  ELEVATED_CONTROL: 1n << 20n,
} as const;

export const OSMIUM_DEFAULT_CAPS =
  OsCap.OUTPUTS |
  OsCap.LAYER_SHELL |
  OsCap.EXCLUSIVE_ZONE |
  OsCap.INPUT_REGION |
  OsCap.WALLPAPER_LAYER |
  OsCap.FOREIGN_TOPLEVEL |
  OsCap.TOPLEVEL_GEOMETRY |
  OsCap.WORKSPACES |
  OsCap.WINDOW_PREVIEW |
  OsCap.GPU_SURFACE_EXPORT |
  OsCap.GLOBAL_SHORTCUTS;

export class SectiumDeviceOfflineError extends Error {
  readonly code = 'DEVICE_OFFLINE' as const;
  readonly pipePath: string;

  constructor(pipePath: string, cause?: unknown) {
    super(`Sectium Host Device is offline at ${pipePath}`);
    this.name = 'SectiumDeviceOfflineError';
    this.pipePath = pipePath;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export function getSectiumDevicePipePath(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? '\\\\.\\pipe\\sectium-dev' : '/tmp/sectium-dev.sock';
}
