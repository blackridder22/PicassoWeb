import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { BrowserManager, loadHtmlPage, loadRemotePage, type LoadedPage, type WaitUntil } from "./browser.js";
import { downloadAssets } from "./assets.js";
import { extractCssVariables, extractFontFaceUrls, extractKeyframes, mergeCssVariables } from "./css.js";
import { UserFacingError } from "./errors.js";
import {
  collectSectionInPage,
  extractAnimationsInPage,
  extractAssetsInPage,
  extractLayoutInPage,
  extractSiteInPage,
  inspectComponentInPage,
} from "./page-extractors.js";
import type {
  AnalyzeOptions,
  AnimationExtraction,
  AssetExtraction,
  AssetRef,
  ComponentInspection,
  LayoutExtraction,
  ScreenshotResult,
  SectionClone,
  SiteAnalysis,
  ToolMetadata,
} from "./types.js";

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
  includeStates: boolean;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

interface RemoteNavOptions {
  url: string;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

export interface ScreenshotOptions extends RemoteNavOptions {
  mode: "viewport" | "fullPage" | "element";
  selector?: string | undefined;
  outputPath?: string | undefined;
  maxHeightPx: number;
}

export interface AssetOptions extends RemoteNavOptions {
  outputDir: string;
  types: string[];
  maxAssets: number;
  maxBytesPerAsset: number;
  maxSvgBytes: number;
}

export interface AnimationOptions extends RemoteNavOptions {
  maxElements: number;
  includeScrollEffects: boolean;
}

export interface LayoutOptions extends RemoteNavOptions {
  rootSelector: string;
  maxDepth: number;
  maxNodes: number;
}

export interface CloneOptions extends RemoteNavOptions {
  selector: string;
  outputDir?: string | undefined;
  includeScreenshot: boolean;
  maxAssets: number;
  maxBytesPerAsset: number;
}

function toMetadata(loaded: LoadedPage, title: string): ToolMetadata {
  return {
    requestedUrl: loaded.requestedUrl,
    finalUrl: loaded.finalUrl,
    title,
    analyzedAt: new Date().toISOString(),
  };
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
      await waitForFonts(loaded.page);
      const pageResult = await loaded.page.evaluate(inspectComponentInPage, {
        selector: options.selector,
        maxMatches: options.maxMatches,
      });
      const warnings = [...loaded.warnings, ...(pageResult.warning ? [pageResult.warning] : [])];

      const states = options.includeStates
        ? await captureInteractionStates(loaded.page, options.selector, options.maxMatches).catch((error) => {
            warnings.push(`Interaction-state capture failed: ${error instanceof Error ? error.message : String(error)}`);
            return [] as Array<ComponentInspection["elements"][number]["states"]>;
          })
        : [];

      const elements = pageResult.elements.map((element, index) => {
        const enriched = { ...element } as ComponentInspection["elements"][number];
        if (states[index]) enriched.states = states[index];
        return enriched;
      });

      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        selector: pageResult.selector,
        matches: pageResult.matches,
        elements,
        warnings,
      };
    } finally {
      await loaded.context.close();
    }
  }

  async captureScreenshot(options: ScreenshotOptions): Promise<ScreenshotResult> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      await loaded.page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
      const warnings = [...loaded.warnings];
      let buffer: Buffer;
      let mimeType = "image/jpeg";

      if (options.mode === "element") {
        if (!options.selector) throw new UserFacingError("Screenshot mode 'element' requires a selector.");
        const locator = loaded.page.locator(options.selector).first();
        await locator.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
        buffer = await locator.screenshot({ type: "png", timeout: options.timeoutMs });
        mimeType = "image/png";
      } else if (options.mode === "fullPage") {
        const dims = await loaded.page.evaluate(() => ({
          width: document.documentElement.scrollWidth,
          height: document.documentElement.scrollHeight,
        }));
        if (dims.height > options.maxHeightPx) {
          warnings.push(`Full page is ${dims.height}px tall; captured the top ${options.maxHeightPx}px only.`);
          buffer = await loaded.page.screenshot({
            type: "jpeg",
            quality: 80,
            clip: { x: 0, y: 0, width: dims.width, height: options.maxHeightPx },
          });
        } else {
          buffer = await loaded.page.screenshot({ type: "jpeg", quality: 80, fullPage: true });
        }
      } else {
        buffer = await loaded.page.screenshot({ type: "jpeg", quality: 80 });
      }

      let savedPath: string | undefined;
      if (options.outputPath) {
        savedPath = path.resolve(options.outputPath);
        await writeFile(savedPath, buffer);
      }

      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        mode: options.mode,
        mimeType,
        data: buffer.toString("base64"),
        bytes: buffer.byteLength,
        ...(savedPath ? { savedPath } : {}),
        ...(options.selector ? { selector: options.selector } : {}),
        warnings,
      };
    } finally {
      await loaded.context.close();
    }
  }

  async extractAssets(options: AssetOptions): Promise<AssetExtraction> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      const snapshot = await loaded.page.evaluate(extractAssetsInPage, {
        maxAssets: options.maxAssets,
        maxSvgBytes: options.maxSvgBytes,
        types: options.types,
      });

      // Raw-CSS fallback for @font-face URLs in cross-origin stylesheets.
      if (options.types.length === 0 || options.types.includes("font")) {
        const known = new Set(snapshot.assets.filter((a) => a.type === "font").map((a) => a.url));
        for (const url of extractFontFaceUrls(loaded.cssTexts, loaded.finalUrl)) {
          if (!known.has(url)) snapshot.assets.push({ type: "font", url, selector: "@font-face" });
        }
      }

      const download = await downloadAssets({
        context: loaded.context,
        assets: snapshot.assets as AssetRef[],
        inlineSvgs: snapshot.inlineSvgs,
        outputDir: options.outputDir,
        allowPrivateNetwork: options.allowPrivateNetwork,
        maxAssets: options.maxAssets,
        maxBytesPerAsset: options.maxBytesPerAsset,
      });

      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        outputDir: download.assetsDir,
        assets: download.manifest,
        inlineSvgs: download.inlineSvgs,
        skipped: download.skipped,
        warnings: [...loaded.warnings, ...snapshot.warnings, ...download.warnings],
      };
    } finally {
      await loaded.context.close();
    }
  }

  async extractAnimations(options: AnimationOptions): Promise<AnimationExtraction> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      await waitForFonts(loaded.page);
      const snapshot = await loaded.page.evaluate(extractAnimationsInPage, {
        maxElements: options.maxElements,
        includeScrollEffects: options.includeScrollEffects,
        maxScrolls: options.maxScrolls,
      });

      // Raw-CSS fallback picks up @keyframes from cross-origin sheets the CSSOM hid.
      const known = new Set(snapshot.keyframes.map((frame) => frame.name));
      const fallback = extractKeyframes(loaded.cssTexts).filter((frame) => !known.has(frame.name));

      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        keyframes: [...snapshot.keyframes, ...fallback],
        animatedElements: snapshot.animatedElements,
        scrollReveals: snapshot.scrollReveals,
        libraries: snapshot.libraries,
        warnings: [...loaded.warnings, ...snapshot.warnings],
      };
    } finally {
      await loaded.context.close();
    }
  }

  async extractLayout(options: LayoutOptions): Promise<LayoutExtraction> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      const snapshot = await loaded.page.evaluate(extractLayoutInPage, {
        rootSelector: options.rootSelector,
        maxDepth: options.maxDepth,
        maxNodes: options.maxNodes,
      });
      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        root: snapshot.root,
        nodeCount: snapshot.nodeCount,
        truncated: snapshot.truncated,
        warnings: [...loaded.warnings, ...snapshot.warnings],
      };
    } finally {
      await loaded.context.close();
    }
  }

  async cloneSection(options: CloneOptions): Promise<SectionClone> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      const snapshot = await loaded.page.evaluate(collectSectionInPage, { selector: options.selector });
      const warnings = [...loaded.warnings, ...snapshot.warnings];
      let { html, css } = snapshot;
      let manifest: SectionClone["assets"] = [];

      if (snapshot.found && options.outputDir) {
        const download = await downloadAssets({
          context: loaded.context,
          assets: snapshot.assetRefs,
          inlineSvgs: [],
          outputDir: options.outputDir,
          allowPrivateNetwork: options.allowPrivateNetwork,
          maxAssets: options.maxAssets,
          maxBytesPerAsset: options.maxBytesPerAsset,
        });
        manifest = download.manifest;
        warnings.push(...download.warnings);
        for (const entry of download.manifest) {
          if (!entry.originalUrl) continue;
          const replacement = `assets/${entry.file}`;
          html = html.split(entry.originalUrl).join(replacement);
          css = css.split(entry.originalUrl).join(replacement);
        }
      }

      let screenshot: SectionClone["screenshot"];
      if (snapshot.found && options.includeScreenshot) {
        const shot = await loaded.page
          .locator(options.selector)
          .first()
          .screenshot({ type: "png", timeout: 5_000 })
          .catch(() => null);
        if (shot) screenshot = { mimeType: "image/png", data: shot.toString("base64") };
      }

      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        selector: options.selector,
        html,
        css,
        assets: manifest,
        assetRefs: options.outputDir ? [] : snapshot.assetRefs,
        ...(screenshot ? { screenshot } : {}),
        warnings,
      };
    } finally {
      await loaded.context.close();
    }
  }

  async close(): Promise<void> {
    await this.browsers.close();
  }
}

const STATE_PROPS = [
  "color",
  "background-color",
  "background-image",
  "border-top-color",
  "border-bottom-color",
  "box-shadow",
  "opacity",
  "transform",
  "text-decoration-color",
  "outline-color",
  "filter",
  "scale",
];

/**
 * Force :hover / :focus / :active on each matched node via CDP and report the computed
 * style properties that change relative to the resting state. Chromium-only.
 */
async function captureInteractionStates(
  page: Page,
  selector: string,
  maxMatches: number,
): Promise<Array<ComponentInspection["elements"][number]["states"]>> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1 })) as { root: { nodeId: number } };
    const { nodeIds } = (await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector })) as {
      nodeIds: number[];
    };

    const styleMap = async (nodeId: number, pseudo: string[]): Promise<Record<string, string>> => {
      if (pseudo.length) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: pseudo });
      const { computedStyle } = (await cdp.send("CSS.getComputedStyleForNode", { nodeId })) as {
        computedStyle: Array<{ name: string; value: string }>;
      };
      if (pseudo.length) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
      const map: Record<string, string> = {};
      for (const { name, value } of computedStyle) {
        if (STATE_PROPS.includes(name)) map[name] = value;
      }
      return map;
    };

    const diff = (base: Record<string, string>, state: Record<string, string>): Record<string, string> | null => {
      const changed: Record<string, string> = {};
      for (const property of STATE_PROPS) {
        if (state[property] !== undefined && state[property] !== base[property]) changed[property] = state[property]!;
      }
      return Object.keys(changed).length ? changed : null;
    };

    const results: Array<ComponentInspection["elements"][number]["states"]> = [];
    for (const nodeId of nodeIds.slice(0, maxMatches)) {
      const base = await styleMap(nodeId, []);
      const hover = diff(base, await styleMap(nodeId, ["hover"]));
      const focus = diff(base, await styleMap(nodeId, ["focus", "focus-visible"]));
      const active = diff(base, await styleMap(nodeId, ["hover", "active"]));
      results.push({
        ...(hover ? { hover } : {}),
        ...(focus ? { focus } : {}),
        ...(active ? { active } : {}),
      });
    }
    return results;
  } finally {
    await cdp.detach().catch(() => undefined);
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
