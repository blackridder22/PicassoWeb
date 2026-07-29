import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContext, Page } from "playwright";
import { BrowserManager, loadHtmlPage, loadRemotePage, type LoadedPage, type WaitUntil } from "./browser.js";
import { downloadAssets } from "./assets.js";
import { diffScreenshotsInPage } from "./compare.js";
import { buildRootVariableBlock, extractCssVariables, extractFontFaceUrls, extractKeyframes, mergeCssVariables } from "./css.js";
import { UserFacingError } from "./errors.js";
import { buildReplicateMd, summarizeKit, type KitData } from "./kit.js";
import { assertUrlAllowed } from "./network.js";
import {
  collectRevealedInPage,
  collectSectionInPage,
  extractAnimationsInPage,
  extractAssetsInPage,
  extractLayoutInPage,
  extractMediaQueriesInPage,
  extractSiteInPage,
  findInteractionTriggersInPage,
  inspectComponentInPage,
  markVisibilityBaselineInPage,
  type PageDesignSnapshot,
} from "./page-extractors.js";
import { extractMediaConditionsFromCss, mergeMediaQueries, parseBreakpoints } from "./responsive.js";
import { PageSessionCache } from "./session.js";
import type {
  AnalyzeOptions,
  AnimationExtraction,
  AssetExtraction,
  AssetRef,
  CompareResult,
  ComponentInspection,
  InteractionCapture,
  LayoutExtraction,
  ReplicationKit,
  ResponsiveExtraction,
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

export interface ResponsiveOptions extends RemoteNavOptions {
  widths: number[];
  outputDir?: string | undefined;
  maxDepth: number;
  maxNodes: number;
  maxHeightPx: number;
}

export interface InteractionCaptureOptions extends RemoteNavOptions {
  maxTriggers: number;
  outputDir?: string | undefined;
  maxInlineScreenshots: number;
  settleMs: number;
}

export interface CompareOptions {
  originalUrl: string;
  replicaUrl?: string | undefined;
  replicaPath?: string | undefined;
  fullPage: boolean;
  maxHeightPx: number;
  threshold: number;
  allowPrivateReplica: boolean;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

export interface KitOptions extends RemoteNavOptions {
  outputDir: string;
  includeMobile: boolean;
  mobileViewportWidth: number;
  mobileViewportHeight: number;
  maxElements: number;
  maxAssets: number;
  maxBytesPerAsset: number;
  maxSvgBytes: number;
  maxHeightPx: number;
}

function toMetadata(loaded: LoadedPage, title: string): ToolMetadata {
  return {
    requestedUrl: loaded.requestedUrl,
    finalUrl: loaded.finalUrl,
    title,
    analyzedAt: new Date().toISOString(),
  };
}

function composeAnalysis(
  loaded: LoadedPage,
  snapshot: PageDesignSnapshot,
  viewport: { width: number; height: number },
): SiteAnalysis {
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
}

async function buildAnalysis(
  loaded: LoadedPage,
  options: AnalyzeOptions,
  viewport: { width: number; height: number },
): Promise<SiteAnalysis> {
  try {
    await waitForFonts(loaded.page);
    const snapshot = await loaded.page.evaluate(extractSiteInPage, options);
    return composeAnalysis(loaded, snapshot, viewport);
  } finally {
    await loaded.context.close();
  }
}

export class DesignAnalyzer {
  private readonly sessions: PageSessionCache<RemoteNavOptions>;

  constructor(private readonly browsers = new BrowserManager()) {
    this.sessions = new PageSessionCache<RemoteNavOptions>((request) => loadRemotePage(this.browsers, request));
  }

  /**
   * Run `fn` against a possibly-cached page session for this URL/viewport. Errors mark
   * the session dirty (closed) since the page state is unknown afterwards.
   */
  private async withSession<T>(
    options: RemoteNavOptions,
    fn: (loaded: LoadedPage, cacheNote: string | null) => Promise<T>,
  ): Promise<T> {
    const acquired = await this.sessions.acquire(options);
    let dirty = false;
    try {
      const cacheNote = acquired.fromCache
        ? `Reused a cached browser session for this URL (loaded ${Math.round(acquired.ageMs / 1000)}s ago).`
        : null;
      return await fn(acquired.loaded, cacheNote);
    } catch (error) {
      dirty = true;
      throw error;
    } finally {
      await acquired.release(dirty);
    }
  }

  async analyzeSite(options: RemoteSourceOptions): Promise<SiteAnalysis> {
    return this.withSession(options, async (loaded, cacheNote) => {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      const snapshot = await loaded.page.evaluate(extractSiteInPage, {
        maxElements: options.maxElements,
        maxComponentExamples: options.maxComponentExamples,
        includeHidden: options.includeHidden,
      });
      const analysis = composeAnalysis(loaded, snapshot, options.viewport);
      if (cacheNote) analysis.warnings.push(cacheNote);
      return analysis;
    });
  }

  async analyzeHtml(options: HtmlSourceOptions): Promise<SiteAnalysis> {
    const loaded = await loadHtmlPage(this.browsers, options);
    return buildAnalysis(loaded, options, options.viewport);
  }

  async inspectComponent(options: InspectRemoteOptions): Promise<ComponentInspection> {
    return this.withSession(options, async (loaded, cacheNote) => {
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

      if (cacheNote) warnings.push(cacheNote);
      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        selector: pageResult.selector,
        matches: pageResult.matches,
        elements,
        warnings,
      };
    });
  }

  async captureScreenshot(options: ScreenshotOptions): Promise<ScreenshotResult> {
    return this.withSession(options, async (loaded, cacheNote) => {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      await loaded.page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
      const warnings = [...loaded.warnings];
      if (cacheNote) warnings.push(cacheNote);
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
    });
  }

  async extractAssets(options: AssetOptions): Promise<AssetExtraction> {
    return this.withSession(options, async (loaded, cacheNote) => {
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
        warnings: [...loaded.warnings, ...snapshot.warnings, ...download.warnings, ...(cacheNote ? [cacheNote] : [])],
      };
    });
  }

  async extractAnimations(options: AnimationOptions): Promise<AnimationExtraction> {
    return this.withSession(options, async (loaded, cacheNote) => {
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
        warnings: [...loaded.warnings, ...snapshot.warnings, ...(cacheNote ? [cacheNote] : [])],
      };
    });
  }

  async extractLayout(options: LayoutOptions): Promise<LayoutExtraction> {
    return this.withSession(options, async (loaded, cacheNote) => {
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
        warnings: [...loaded.warnings, ...snapshot.warnings, ...(cacheNote ? [cacheNote] : [])],
      };
    });
  }

  async cloneSection(options: CloneOptions): Promise<SectionClone> {
    return this.withSession(options, async (loaded, cacheNote) => {
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      const snapshot = await loaded.page.evaluate(collectSectionInPage, { selector: options.selector });
      const warnings = [...loaded.warnings, ...snapshot.warnings, ...(cacheNote ? [cacheNote] : [])];
      let { html, css } = snapshot;
      if (snapshot.found) {
        const rootBlock = buildRootVariableBlock(css, snapshot.customProperties);
        if (rootBlock) css = `${rootBlock}\n\n${css}`;
      }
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
    });
  }

  // extractResponsive, createReplicationKit, compareReplica, and captureInteractions
  // deliberately bypass the session cache: they resize the viewport, freeze animations,
  // or click through the page, leaving state unfit for reuse.
  async extractResponsive(options: ResponsiveOptions): Promise<ResponsiveExtraction> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      const warnings = [...loaded.warnings];
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);

      const mediaInPage = await loaded.page.evaluate(extractMediaQueriesInPage);
      if (mediaInPage.inaccessibleSheets > 0) {
        warnings.push(
          `${mediaInPage.inaccessibleSheets} cross-origin stylesheet(s) were unreadable; their media-query conditions were recovered from raw CSS where possible.`,
        );
      }
      const mediaQueries = mergeMediaQueries(mediaInPage.queries, extractMediaConditionsFromCss(loaded.cssTexts));
      const breakpoints = parseBreakpoints(mediaQueries.map((query) => query.condition));

      let screenshotsDir: string | undefined;
      if (options.outputDir) {
        screenshotsDir = path.resolve(options.outputDir);
        await mkdir(screenshotsDir, { recursive: true });
      }

      const viewports: ResponsiveExtraction["viewports"] = [];
      for (const width of options.widths) {
        await loaded.page.setViewportSize({ width, height: options.viewport.height });
        await loaded.page.waitForTimeout(350);
        if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
        await loaded.page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
        await loaded.page.waitForTimeout(150);

        const layout = await loaded.page.evaluate(extractLayoutInPage, {
          rootSelector: "body",
          maxDepth: options.maxDepth,
          maxNodes: options.maxNodes,
        });
        warnings.push(...layout.warnings);
        const pageHeight = await loaded.page.evaluate(() => document.documentElement.scrollHeight);

        let screenshotPath: string | undefined;
        if (screenshotsDir) {
          screenshotPath = path.join(screenshotsDir, `responsive-${width}.jpg`);
          const shot = await loaded.page.screenshot({
            type: "jpeg",
            quality: 80,
            clip: { x: 0, y: 0, width, height: Math.min(pageHeight, options.maxHeightPx) },
          });
          await writeFile(screenshotPath, shot);
        }

        viewports.push({
          width,
          pageHeight,
          layout: layout.root,
          ...(screenshotPath ? { screenshotPath } : {}),
        });
      }

      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        breakpoints,
        mediaQueries: mediaQueries.slice(0, 100),
        viewports,
        warnings,
      };
    } finally {
      await loaded.context.close();
    }
  }

  async captureInteractions(options: InteractionCaptureOptions): Promise<InteractionCapture> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      const warnings = [...loaded.warnings];
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      await loaded.page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);

      const triggers = await loaded.page.evaluate(findInteractionTriggersInPage, { maxTriggers: options.maxTriggers });
      let screenshotsDir: string | undefined;
      if (options.outputDir) {
        screenshotsDir = path.resolve(options.outputDir);
        await mkdir(screenshotsDir, { recursive: true });
      }

      const interactions: InteractionCapture["interactions"] = [];
      let inlineScreenshots = 0;
      for (const [index, trigger] of triggers.entries()) {
        try {
          await loaded.page.evaluate(markVisibilityBaselineInPage);
          const locator = loaded.page.locator(trigger.selector).first();
          if (trigger.action === "hover") {
            await locator.hover({ timeout: 3_000 });
          } else {
            await locator.click({ timeout: 3_000 });
          }
          await loaded.page.waitForTimeout(options.settleMs);

          if (loaded.page.url() !== loaded.finalUrl) {
            warnings.push(`Trigger "${trigger.selector}" navigated away; went back without capturing.`);
            await loaded.page.goBack({ timeout: options.timeoutMs, waitUntil: "domcontentloaded" }).catch(() => undefined);
            await loaded.page.waitForTimeout(300);
            continue;
          }

          const revealed = await loaded.page.evaluate(collectRevealedInPage, { maxRevealed: 8, maxHtmlBytes: 8_000 });
          if (revealed.length) {
            const entry: InteractionCapture["interactions"][number] = { trigger, revealed };
            // Screenshot the largest revealed root while it is still open.
            const target = [...revealed].sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0]!;
            const shot = await loaded.page
              .locator(target.selector)
              .first()
              .screenshot({ type: "png", timeout: 3_000 })
              .catch(() => null);
            if (shot) {
              if (screenshotsDir) {
                const file = path.join(screenshotsDir, `interaction-${index + 1}.png`);
                await writeFile(file, shot);
                entry.screenshotPath = file;
              }
              if (inlineScreenshots < options.maxInlineScreenshots) {
                entry.screenshot = { mimeType: "image/png", data: shot.toString("base64") };
                inlineScreenshots += 1;
              }
            }
            interactions.push(entry);
          }

          // Dismiss: toggle back if the trigger reports expanded, then Escape + park the mouse.
          const expanded = await locator.getAttribute("aria-expanded").catch(() => null);
          if (expanded === "true") await locator.click({ timeout: 2_000 }).catch(() => undefined);
          await loaded.page.keyboard.press("Escape").catch(() => undefined);
          await loaded.page.mouse.move(2, 2).catch(() => undefined);
          await loaded.page.waitForTimeout(150);
        } catch (error) {
          warnings.push(`Trigger "${trigger.selector}" failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
        }
      }

      return {
        metadata: toMetadata(loaded, await loaded.page.title()),
        triggersFound: triggers.length,
        interactions,
        warnings,
      };
    } finally {
      await loaded.context.close();
    }
  }

  async compareReplica(options: CompareOptions): Promise<CompareResult> {
    const sources = [options.replicaUrl, options.replicaPath].filter(Boolean);
    if (sources.length !== 1) {
      throw new UserFacingError("Provide exactly one of replicaUrl or replicaPath.");
    }

    const original = await loadRemotePage(this.browsers, { ...options, url: options.originalUrl });
    try {
      const warnings = [...original.warnings];
      const shotOriginal = await captureForCompare(original.page, options, warnings);
      const replica = await this.loadReplicaPage(options);
      try {
        const shotReplica = await captureForCompare(replica.page, options, warnings);
        if (Math.abs(shotOriginal.pageHeight - shotReplica.pageHeight) > shotOriginal.pageHeight * 0.02) {
          warnings.push(
            `Page heights differ: original ${shotOriginal.pageHeight}px vs replica ${shotReplica.pageHeight}px. Only the overlapping region was compared.`,
          );
        }

        // The diff runs on a fresh blank page (no site CSP to block data: images).
        const diffPage = await original.context.newPage();
        const diff = await diffPage.evaluate(diffScreenshotsInPage, {
          imageA: `data:image/png;base64,${shotOriginal.data}`,
          imageB: `data:image/png;base64,${shotReplica.data}`,
          threshold: options.threshold,
          cellSizePx: 200,
          maxRegions: 12,
        });

        const matchPercent = diff.totalPixels
          ? Math.round((1 - diff.mismatchedPixels / diff.totalPixels) * 10_000) / 100
          : 0;
        return {
          metadata: {
            originalUrl: original.finalUrl,
            replicaSource: replica.source,
            analyzedAt: new Date().toISOString(),
          },
          viewport: options.viewport,
          original: { width: shotOriginal.width, height: shotOriginal.height },
          replica: { width: shotReplica.width, height: shotReplica.height },
          compared: { width: diff.width, height: diff.height },
          matchPercent,
          mismatchedPixels: diff.mismatchedPixels,
          totalPixels: diff.totalPixels,
          worstRegions: diff.worstRegions,
          ...(diff.diffImage ? { diffImage: { mimeType: "image/png", data: diff.diffImage } } : {}),
          warnings,
        };
      } finally {
        await replica.context.close();
      }
    } finally {
      await original.context.close();
    }
  }

  async createReplicationKit(options: KitOptions): Promise<ReplicationKit> {
    const loaded = await loadRemotePage(this.browsers, options);
    try {
      const warnings: string[] = [];
      if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
      await waitForFonts(loaded.page);
      const outputDir = path.resolve(options.outputDir);
      const screenshotsDir = path.join(outputDir, "screenshots");
      await mkdir(screenshotsDir, { recursive: true });

      const designSnapshot = await loaded.page.evaluate(extractSiteInPage, {
        maxElements: options.maxElements,
        maxComponentExamples: 3,
        includeHidden: false,
      });
      const design = composeAnalysis(loaded, designSnapshot, options.viewport);

      const layoutDesktop = await loaded.page.evaluate(extractLayoutInPage, {
        rootSelector: "body",
        maxDepth: 8,
        maxNodes: 400,
      });
      warnings.push(...layoutDesktop.warnings);

      const animSnapshot = await loaded.page.evaluate(extractAnimationsInPage, {
        maxElements: options.maxElements,
        includeScrollEffects: true,
        maxScrolls: options.maxScrolls,
      });
      const knownKeyframes = new Set(animSnapshot.keyframes.map((frame) => frame.name));
      const animations = {
        keyframes: [...animSnapshot.keyframes, ...extractKeyframes(loaded.cssTexts).filter((frame) => !knownKeyframes.has(frame.name))],
        animatedElements: animSnapshot.animatedElements,
        scrollReveals: animSnapshot.scrollReveals,
        libraries: animSnapshot.libraries,
      };
      warnings.push(...animSnapshot.warnings);

      const assetSnapshot = await loaded.page.evaluate(extractAssetsInPage, {
        maxAssets: options.maxAssets,
        maxSvgBytes: options.maxSvgBytes,
        types: [],
      });
      const knownFonts = new Set(assetSnapshot.assets.filter((asset) => asset.type === "font").map((asset) => asset.url));
      for (const url of extractFontFaceUrls(loaded.cssTexts, loaded.finalUrl)) {
        if (!knownFonts.has(url)) assetSnapshot.assets.push({ type: "font", url, selector: "@font-face" });
      }
      const download = await downloadAssets({
        context: loaded.context,
        assets: assetSnapshot.assets as AssetRef[],
        inlineSvgs: assetSnapshot.inlineSvgs,
        outputDir,
        allowPrivateNetwork: options.allowPrivateNetwork,
        maxAssets: options.maxAssets,
        maxBytesPerAsset: options.maxBytesPerAsset,
      });
      warnings.push(...assetSnapshot.warnings, ...download.warnings);

      await loaded.page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
      const viewportShot = await loaded.page.screenshot({ type: "jpeg", quality: 80 });
      await writeFile(path.join(screenshotsDir, "desktop-viewport.jpg"), viewportShot);
      const desktopDims = await loaded.page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      }));
      const desktopFull = await loaded.page.screenshot({
        type: "jpeg",
        quality: 80,
        clip: { x: 0, y: 0, width: options.viewport.width, height: Math.min(desktopDims.height, options.maxHeightPx) },
      });
      await writeFile(path.join(screenshotsDir, "desktop-full.jpg"), desktopFull);

      let layoutMobile: typeof layoutDesktop | null = null;
      const files = [
        "REPLICATE.md",
        "design.json",
        "layout.json",
        "animations.json",
        "screenshots/desktop-viewport.jpg",
        "screenshots/desktop-full.jpg",
        `assets/ (${download.manifest.length + download.inlineSvgs.length} files + manifest.json)`,
      ];
      if (options.includeMobile) {
        await loaded.page.setViewportSize({ width: options.mobileViewportWidth, height: options.mobileViewportHeight });
        await loaded.page.waitForTimeout(400);
        await autoScrollPage(loaded.page, options.maxScrolls);
        await loaded.page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
        await loaded.page.waitForTimeout(150);
        const mobileDims = await loaded.page.evaluate(() => ({
          width: document.documentElement.scrollWidth,
          height: document.documentElement.scrollHeight,
        }));
        const mobileFull = await loaded.page.screenshot({
          type: "jpeg",
          quality: 80,
          clip: { x: 0, y: 0, width: options.mobileViewportWidth, height: Math.min(mobileDims.height, options.maxHeightPx) },
        });
        await writeFile(path.join(screenshotsDir, "mobile-full.jpg"), mobileFull);
        layoutMobile = await loaded.page.evaluate(extractLayoutInPage, {
          rootSelector: "body",
          maxDepth: 8,
          maxNodes: 400,
        });
        files.splice(6, 0, "screenshots/mobile-full.jpg");
      }

      const kitData: KitData = {
        url: loaded.finalUrl,
        title: design.metadata.title,
        viewport: options.viewport,
        design,
        layoutDesktop: layoutDesktop.root,
        layoutMobile: layoutMobile?.root ?? null,
        animations,
        manifest: download.manifest,
        inlineSvgCount: download.inlineSvgs.length,
        skippedAssets: download.skipped.length,
        files,
      };
      await writeFile(path.join(outputDir, "design.json"), JSON.stringify(design, null, 2));
      await writeFile(
        path.join(outputDir, "layout.json"),
        JSON.stringify({ desktop: layoutDesktop.root, mobile: layoutMobile?.root ?? null }, null, 2),
      );
      await writeFile(path.join(outputDir, "animations.json"), JSON.stringify(animations, null, 2));
      await writeFile(path.join(outputDir, "REPLICATE.md"), buildReplicateMd(kitData));

      return {
        metadata: toMetadata(loaded, design.metadata.title),
        outputDir,
        files,
        summary: summarizeKit(kitData),
        screenshot: { mimeType: "image/jpeg", data: viewportShot.toString("base64") },
        warnings: [...design.warnings, ...warnings],
      };
    } finally {
      await loaded.context.close();
    }
  }

  private async loadReplicaPage(options: CompareOptions): Promise<{ context: BrowserContext; page: Page; source: string }> {
    const { context, page } = await this.browsers.newPage({ viewport: options.viewport });
    try {
      if (options.replicaPath) {
        const resolved = path.resolve(options.replicaPath);
        await page.goto(pathToFileURL(resolved).href, { timeout: options.timeoutMs, waitUntil: "load" });
        return { context, page, source: resolved };
      }
      const url = await assertUrlAllowed(options.replicaUrl!, options.allowPrivateReplica);
      await page.goto(url.href, { timeout: options.timeoutMs, waitUntil: options.waitUntil });
      return { context, page, source: url.href };
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.sessions.closeAll();
    await this.browsers.close();
  }
}

/**
 * Deterministic screenshot for diffing: freeze animations/transitions, pause videos,
 * scroll to the top, and capture PNG of the overlapping page region.
 */
async function captureForCompare(
  page: Page,
  options: Pick<CompareOptions, "fullPage" | "maxHeightPx" | "viewport" | "autoScroll" | "maxScrolls">,
  warnings: string[],
): Promise<{ data: string; width: number; height: number; pageHeight: number }> {
  if (options.autoScroll) await autoScrollPage(page, options.maxScrolls);
  await waitForFonts(page);
  await page
    .addStyleTag({
      content:
        "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}html{scroll-behavior:auto!important}",
    })
    .catch(() => {
      warnings.push("Could not inject the animation-freeze style (likely CSP); the diff may include moving elements.");
    });
  await page
    .evaluate(() => {
      for (const video of document.querySelectorAll("video")) video.pause();
      window.scrollTo(0, 0);
    })
    .catch(() => undefined);
  await page.waitForTimeout(150);

  const dims = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }));
  const height = options.fullPage ? Math.min(dims.height, options.maxHeightPx) : options.viewport.height;
  const buffer = await page.screenshot({
    type: "png",
    clip: { x: 0, y: 0, width: options.viewport.width, height },
  });
  return { data: buffer.toString("base64"), width: options.viewport.width, height, pageHeight: dims.height };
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
