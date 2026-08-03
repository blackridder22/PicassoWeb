import type { BrowserContext, Page } from "playwright";
import type { BrowserPageOptions, LoadedPage, WaitUntil } from "../../browser.js";

export interface RemoteNavigationOptions {
  url: string;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
  networkIdleBonusMs?: number | undefined;
}

export interface ToolHost {
  withSession<T>(
    options: RemoteNavigationOptions,
    fn: (loaded: LoadedPage, cacheNote: string | null) => Promise<T>,
  ): Promise<T>;
  loadPage(options: RemoteNavigationOptions): Promise<LoadedPage>;
  newPage(options: BrowserPageOptions): Promise<{ context: BrowserContext; page: Page }>;
}
