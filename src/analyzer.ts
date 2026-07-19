import type { Page } from "playwright";
import { BrowserManager, loadHtmlPage, loadRemotePage, type LoadedPage, type WaitUntil } from "./browser.js";
import { extractCssVariables, mergeCssVariables } from "./css.js";
import { extractSiteInPage, inspectComponentInPage } from "./page-extractors.js";
import type { AnalyzeOptions, ComponentInspection, SiteAnalysis } from "./types.js";

export interface RemoteSourceOptions extends AnalyzeOptions {
  url: string;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

export interface HtmlSourceOptions extends AnalyzeOptions {
  html: string;
  css?: string | undefined;
  baseUrl?: string | undefined;
  timeoutMs: number;
  viewport: { width: number; height: number };
}

export interface InspectRemoteOptions {
  url: string;
  selector: string;
  maxMatches: number;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

async function buildAnalysis(
  loaded: LoadedPage,
  options: AnalyzeOptions,
  viewport: { width: number; height: number },
): Promise<SiteAnalysis> {
  try {
    await waitForFonts(loaded.page);
    const snapshot = await loaded.page.evaluate(extractSiteInPage, options);
    const externalTokens = extractCssVariables(loaded.cssTexts);
    const mergedTokens = mergeCssVariables(snapshot.tokens, externalTokens);
    const tokenLimitReached = mergedTokens.length > 1_000;
    return {
      metadata: {
        requestedUrl: loaded.requestedUrl,
        finalUrl: loaded.finalUrl,
        title: snapshot.title,
        description: snapshot.description,
        language: snapshot.language,
        viewport,
        analyzedElements: snapshot.analyzedElements,
        totalElements: snapshot.totalElements,
        truncated: snapshot.truncated,
        analyzedAt: new Date().toISOString(),
      },
      colors: snapshot.colors,
      typography: snapshot.typography,
      components: snapshot.components,
      tokens: mergedTokens.slice(0, 1_000),
      primitives: snapshot.primitives,
      warnings: [
        ...loaded.warnings,
        ...snapshot.warnings,
        ...(tokenLimitReached ? ["CSS variable output was limited to the first 1,000 tokens."] : []),
      ],
    };
  } finally {
    await loaded.context.close();
  }
}

export class DesignAnalyzer {
  constructor(private readonly browsers = new BrowserManager()) {}

  async analyzeSite(options: RemoteSourceOptions): Promise<SiteAnalysis> {
    const loaded = await loadRemotePage(this.browsers, options);
    if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
    return buildAnalysis(loaded, options, options.viewport);
  }

  async analyzeHtml(options: HtmlSourceOptions): Promise<SiteAnalysis> {
    const loaded = await loadHtmlPage(this.browsers, options);
    return buildAnalysis(loaded, options, options.viewport);
  }

  async inspectComponent(options: InspectRemoteOptions): Promise<ComponentInspection> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      const pageResult = await loaded.page.evaluate(inspectComponentInPage, {
        selector: options.selector,
        maxMatches: options.maxMatches,
      });
      return {
        metadata: {
          requestedUrl: loaded.requestedUrl,
          finalUrl: loaded.finalUrl,
          title: await loaded.page.title(),
          analyzedAt: new Date().toISOString(),
        },
        selector: pageResult.selector,
        matches: pageResult.matches,
        elements: pageResult.elements,
        warnings: [
          ...loaded.warnings,
          ...(pageResult.warning ? [pageResult.warning] : []),
        ],
      };
    } finally {
      await loaded.context.close();
    }
  }

  async close(): Promise<void> {
    await this.browsers.close();
  }
}

export async function waitForFonts(page: Page, timeoutMs = 3_000): Promise<void> {
  await page
    .evaluate(async (timeout) => {
      if (!("fonts" in document)) return;
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => setTimeout(resolve, timeout)),
      ]);
    }, timeoutMs)
    .catch(() => undefined);
}

export async function autoScrollPage(page: Page, maxScrolls: number): Promise<void> {
  await page
    .evaluate(async (limit) => {
      const pause = (milliseconds: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
      for (let index = 0; index < limit; index += 1) {
        const before = window.scrollY;
        window.scrollBy(0, Math.max(300, Math.floor(window.innerHeight * 0.8)));
        await pause(120);
        const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
        if (atBottom || window.scrollY === before) break;
      }
      window.scrollTo(0, 0);
      await pause(100);
    }, maxScrolls)
    .catch(() => undefined);
}
