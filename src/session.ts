import type { LoadedPage } from "./browser.js";

export interface SessionRequest {
  url: string;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
}

export interface AcquiredSession {
  loaded: LoadedPage;
  fromCache: boolean;
  ageMs: number;
  /** Return the session. Pass dirty=true when the page state was mutated beyond reuse. */
  release: (dirty?: boolean) => Promise<void>;
}

interface CacheEntry {
  loaded: LoadedPage;
  loadedAt: number;
  lastUsed: number;
  inUse: boolean;
}

/**
 * Small LRU of loaded pages so consecutive tool calls against the same URL skip the
 * full navigation (typically 2–5s each). Entries expire by age since load; a dirty
 * release (mutated viewport, frozen animations, errors) closes instead of caching.
 */
export class PageSessionCache<TRequest extends SessionRequest = SessionRequest> {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(
    private readonly loader: (request: TRequest) => Promise<LoadedPage>,
    private readonly maxEntries = 3,
    private readonly ttlMs = 120_000,
    private readonly now: () => number = Date.now,
  ) {}

  private keyFor(request: SessionRequest): string {
    return [
      request.url,
      `${request.viewport.width}x${request.viewport.height}`,
      request.userAgent ?? "",
      request.allowPrivateNetwork ? "private" : "public",
    ].join("|");
  }

  async acquire(request: TRequest): Promise<AcquiredSession> {
    const key = this.keyFor(request);
    const entry = this.entries.get(key);
    const now = this.now();

    if (entry && !entry.inUse) {
      const expired = now - entry.loadedAt > this.ttlMs;
      const closed = entry.loaded.page.isClosed();
      if (!expired && !closed) {
        entry.inUse = true;
        entry.lastUsed = now;
        return {
          loaded: entry.loaded,
          fromCache: true,
          ageMs: now - entry.loadedAt,
          release: async (dirty = false) => {
            if (dirty || entry.loaded.page.isClosed()) {
              this.entries.delete(key);
              await entry.loaded.context.close().catch(() => undefined);
            } else {
              entry.inUse = false;
              entry.lastUsed = this.now();
            }
          },
        };
      }
      this.entries.delete(key);
      await entry.loaded.context.close().catch(() => undefined);
    }

    const busy = entry?.inUse === true;
    const loaded = await this.loader(request);
    const loadedAt = this.now();
    return {
      loaded,
      fromCache: false,
      ageMs: 0,
      release: async (dirty = false) => {
        // A parallel call on a busy key never caches — the busy entry keeps its slot.
        if (dirty || busy || loaded.page.isClosed()) {
          await loaded.context.close().catch(() => undefined);
          return;
        }
        const existing = this.entries.get(key);
        if (existing && existing.loaded !== loaded) {
          if (existing.inUse) {
            await loaded.context.close().catch(() => undefined);
            return;
          }
          this.entries.delete(key);
          await existing.loaded.context.close().catch(() => undefined);
        }
        this.entries.set(key, { loaded, loadedAt, lastUsed: this.now(), inUse: false });
        await this.evictOverflow();
      },
    };
  }

  private async evictOverflow(): Promise<void> {
    while (this.entries.size > this.maxEntries) {
      let oldestKey: string | undefined;
      let oldestUsed = Number.POSITIVE_INFINITY;
      for (const [key, entry] of this.entries) {
        if (entry.inUse) continue;
        if (entry.lastUsed < oldestUsed) {
          oldestUsed = entry.lastUsed;
          oldestKey = key;
        }
      }
      if (!oldestKey) return;
      const evicted = this.entries.get(oldestKey)!;
      this.entries.delete(oldestKey);
      await evicted.loaded.context.close().catch(() => undefined);
    }
  }

  async closeAll(): Promise<void> {
    const open = [...this.entries.values()];
    this.entries.clear();
    await Promise.allSettled(open.map((entry) => entry.loaded.context.close()));
  }
}
