/**
 * @file sections/sectium-device/devtools-plane.mts
 * @description Command-channel DevTools & Cross-Tab IDE plane keeping
 * `channel: 'display'` 100% pure visual art while exposing structured
 * cross-tab inspection and WHATWG ReadableStream fan-out on `channel: 'command'`.
 */
import type { SectiumChannelAttachment } from './protocol.mts';

export type DevToolsClientKind = 'vscode' | 'antigravity' | 'agent' | 'cli';

export interface DevToolsTabContext {
  tabId: string;
  url: string;
  title: string;
  origin: string;
  active: boolean;
  metadata: Record<string, unknown>;
  registeredAt: number;
  updatedAt: number;
}

export interface DevToolsClientBinding {
  clientId: string;
  kind: DevToolsClientKind;
  channel: 'command';
  attachedAt: number;
  capabilities: string[];
}

export type DevToolsPlaneEvent =
  | { type: 'tab-registered'; channel: 'command'; timestamp: number; tab: DevToolsTabContext }
  | { type: 'tab-unregistered'; channel: 'command'; timestamp: number; tabId: string }
  | { type: 'client-attached'; channel: 'command'; timestamp: number; client: DevToolsClientBinding }
  | { type: 'client-detached'; channel: 'command'; timestamp: number; clientId: string };

export class SectiumDevToolsPlane {
  readonly planeId: string;
  readonly #tabs = new Map<string, DevToolsTabContext>();
  readonly #clients = new Map<string, DevToolsClientBinding>();
  readonly #listeners = new Set<(ev: DevToolsPlaneEvent) => void>();
  #attachment: SectiumChannelAttachment | null = null;

  constructor(planeId = 'osmium-devtools') {
    this.planeId = planeId;
  }

  attachCommandChannel(attachment: SectiumChannelAttachment): void {
    if (attachment.channel !== 'command') {
      throw new Error('SectiumDevToolsPlane MUST attach strictly to channel "command"');
    }
    this.#attachment = attachment;
  }

  getAttachment(): SectiumChannelAttachment | null {
    return this.#attachment;
  }

  registerTab(input: {
    tabId: string;
    url: string;
    title: string;
    origin: string;
    active?: boolean;
    metadata?: Record<string, unknown>;
  }): DevToolsTabContext {
    const now = Date.now();
    const tab: DevToolsTabContext = {
      tabId: input.tabId,
      url: input.url,
      title: input.title,
      origin: input.origin,
      active: input.active ?? false,
      metadata: { ...(input.metadata ?? {}) },
      registeredAt: now,
      updatedAt: now,
    };
    this.#tabs.set(tab.tabId, tab);
    this.#emit({ type: 'tab-registered', channel: 'command', timestamp: now, tab });
    return tab;
  }

  unregisterTab(tabId: string): boolean {
    if (!this.#tabs.delete(tabId)) return false;
    this.#emit({ type: 'tab-unregistered', channel: 'command', timestamp: Date.now(), tabId });
    return true;
  }

  attachClient(clientId: string, kind: DevToolsClientKind, capabilities: string[] = []): DevToolsClientBinding {
    const now = Date.now();
    const binding: DevToolsClientBinding = {
      clientId,
      kind,
      channel: 'command',
      attachedAt: now,
      capabilities: [...capabilities],
    };
    this.#clients.set(clientId, binding);
    this.#emit({ type: 'client-attached', channel: 'command', timestamp: now, client: binding });
    return binding;
  }

  detachClient(clientId: string): boolean {
    if (!this.#clients.delete(clientId)) return false;
    this.#emit({ type: 'client-detached', channel: 'command', timestamp: Date.now(), clientId });
    return true;
  }

  getCrossTabContext(): {
    channel: 'command';
    planeId: string;
    tabCount: number;
    tabs: DevToolsTabContext[];
    clients: DevToolsClientBinding[];
  } {
    return {
      channel: 'command',
      planeId: this.planeId,
      tabCount: this.#tabs.size,
      tabs: [...this.#tabs.values()],
      clients: [...this.#clients.values()],
    };
  }

  createEventStream(): ReadableStream<DevToolsPlaneEvent> {
    let listener: ((ev: DevToolsPlaneEvent) => void) | null = null;
    return new ReadableStream<DevToolsPlaneEvent>({
      start: (controller) => {
        listener = (ev) => controller.enqueue(ev);
        this.#listeners.add(listener);
      },
      cancel: () => {
        if (listener) this.#listeners.delete(listener);
      },
    });
  }

  #emit(ev: DevToolsPlaneEvent): void {
    for (const l of this.#listeners) {
      l(ev);
    }
  }
}
