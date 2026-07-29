import { describe, expect, it } from "vitest";
import type { LoadedPage } from "../src/browser.js";
import { PageSessionCache, type SessionRequest } from "../src/session.js";

interface FakePage {
  loaded: LoadedPage;
  closed: () => boolean;
}

function fakeLoadedPage(url: string): FakePage {
  let closed = false;
  const loaded = {
    context: { close: async () => void (closed = true) },
    page: { isClosed: () => closed },
    requestedUrl: url,
    finalUrl: url,
    cssTexts: [],
    warnings: [],
  } as unknown as LoadedPage;
  return { loaded, closed: () => closed };
}

function makeRequest(url: string, width = 1280): SessionRequest {
  return { url, viewport: { width, height: 900 }, allowPrivateNetwork: false };
}

function makeCache(options?: { maxEntries?: number; ttlMs?: number }) {
  let clock = 0;
  const pages: FakePage[] = [];
  let loads = 0;
  const cache = new PageSessionCache(
    async (request: SessionRequest) => {
      loads += 1;
      const page = fakeLoadedPage(request.url);
      pages.push(page);
      return page.loaded;
    },
    options?.maxEntries ?? 3,
    options?.ttlMs ?? 120_000,
    () => clock,
  );
  return { cache, pages, loadCount: () => loads, tick: (ms: number) => void (clock += ms) };
}

describe("page session cache", () => {
  it("reuses a released session for the same url and viewport", async () => {
    const { cache, loadCount } = makeCache();
    const first = await cache.acquire(makeRequest("https://a.test/"));
    await first.release();
    const second = await cache.acquire(makeRequest("https://a.test/"));
    expect(second.fromCache).toBe(true);
    expect(second.loaded).toBe(first.loaded);
    expect(loadCount()).toBe(1);
  });

  it("loads fresh for a different viewport", async () => {
    const { cache, loadCount } = makeCache();
    const first = await cache.acquire(makeRequest("https://a.test/", 1280));
    await first.release();
    const second = await cache.acquire(makeRequest("https://a.test/", 390));
    expect(second.fromCache).toBe(false);
    expect(loadCount()).toBe(2);
  });

  it("expires sessions by age since load and closes them", async () => {
    const { cache, pages, tick } = makeCache({ ttlMs: 1_000 });
    const first = await cache.acquire(makeRequest("https://a.test/"));
    await first.release();
    tick(1_500);
    const second = await cache.acquire(makeRequest("https://a.test/"));
    expect(second.fromCache).toBe(false);
    expect(pages[0]!.closed()).toBe(true);
  });

  it("closes instead of caching on a dirty release", async () => {
    const { cache, pages, loadCount } = makeCache();
    const first = await cache.acquire(makeRequest("https://a.test/"));
    await first.release(true);
    expect(pages[0]!.closed()).toBe(true);
    const second = await cache.acquire(makeRequest("https://a.test/"));
    expect(second.fromCache).toBe(false);
    expect(loadCount()).toBe(2);
  });

  it("evicts the least recently used session beyond maxEntries", async () => {
    const { cache, pages } = makeCache({ maxEntries: 2 });
    for (const url of ["https://a.test/", "https://b.test/", "https://c.test/"]) {
      const acquired = await cache.acquire(makeRequest(url));
      await acquired.release();
    }
    expect(pages[0]!.closed()).toBe(true);
    expect(pages[1]!.closed()).toBe(false);
    expect(pages[2]!.closed()).toBe(false);
  });

  it("does not hand a busy session to a concurrent caller", async () => {
    const { cache, loadCount } = makeCache();
    const first = await cache.acquire(makeRequest("https://a.test/"));
    const second = await cache.acquire(makeRequest("https://a.test/"));
    expect(second.fromCache).toBe(false);
    expect(loadCount()).toBe(2);
    await second.release();
    await first.release();
    const third = await cache.acquire(makeRequest("https://a.test/"));
    expect(third.fromCache).toBe(true);
    expect(third.loaded).toBe(first.loaded);
  });

  it("closeAll closes every cached session", async () => {
    const { cache, pages } = makeCache();
    const first = await cache.acquire(makeRequest("https://a.test/"));
    await first.release();
    await cache.closeAll();
    expect(pages[0]!.closed()).toBe(true);
  });
});
