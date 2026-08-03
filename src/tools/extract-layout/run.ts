import { autoScrollPage, waitForFonts } from "../../analyzer.js";
import type { WaitUntil } from "../../browser.js";
import type { ToolHost } from "../shared/host.js";
import { extractLayoutInPage } from "./extractor.js";
import type { LayoutExtraction } from "./types.js";

export interface LayoutOptions {
  url: string;
  rootSelector: string;
  maxDepth: number;
  maxNodes: number;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

export async function runExtractLayout(host: ToolHost, options: LayoutOptions): Promise<LayoutExtraction> {
  return host.withSession(options, async (loaded, cacheNote) => {
    if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
    await waitForFonts(loaded.page);
    const snapshot = await loaded.page.evaluate(extractLayoutInPage, {
      rootSelector: options.rootSelector,
      maxDepth: options.maxDepth,
      maxNodes: options.maxNodes,
    });
    return {
      metadata: {
        requestedUrl: loaded.requestedUrl,
        finalUrl: loaded.finalUrl,
        title: await loaded.page.title(),
        analyzedAt: new Date().toISOString(),
      },
      root: snapshot.root,
      nodeCount: snapshot.nodeCount,
      truncated: snapshot.truncated,
      warnings: [...loaded.warnings, ...snapshot.warnings, ...(cacheNote ? [cacheNote] : [])],
    };
  });
}
