import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContext, Page } from "playwright";
import type { LoadedPage, WaitUntil } from "../../browser.js";
import { UserFacingError } from "../../errors.js";
import { extractLayoutInPage } from "../../page-extractors.js";
import type { ToolHost } from "../shared/host.js";
import { attributeWorstRegions } from "./attribute.js";
import { captureForCompare } from "./capture.js";
import { diffScreenshotsInPage, type ColorMetric } from "./diff.js";
import { compareAlignedSections } from "./sections.js";
import type { CompareResult } from "./types.js";

export interface CompareOptions {
  originalUrl: string;
  replicaUrl?: string | undefined;
  replicaPath?: string | undefined;
  fullPage: boolean;
  maxHeightPx: number;
  threshold: number;
  colorMetric: ColorMetric;
  ignoreAntialiasing: boolean;
  attributeRegions: boolean;
  selfCheck: boolean;
  alignSections: boolean;
  allowPrivateReplica: boolean;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

interface ReplicaPage {
  context: BrowserContext;
  page: Page;
  source: string;
  warnings: string[];
}

export function validateCompareSources(options: Pick<CompareOptions, "replicaUrl" | "replicaPath" | "selfCheck">): void {
  const sources = [options.replicaUrl, options.replicaPath].filter(Boolean);
  if (options.selfCheck) {
    if (sources.length) throw new UserFacingError("selfCheck cannot be combined with replicaUrl or replicaPath.");
    return;
  }
  if (sources.length !== 1) throw new UserFacingError("Provide exactly one of replicaUrl or replicaPath.");
}

async function loadReplicaPage(host: ToolHost, options: CompareOptions): Promise<ReplicaPage> {
  if (options.selfCheck) {
    const loaded = await host.loadPage({ ...options, url: options.originalUrl });
    return { context: loaded.context, page: loaded.page, source: loaded.finalUrl, warnings: loaded.warnings };
  }
  if (options.replicaUrl) {
    const loaded = await host.loadPage({
      ...options,
      url: options.replicaUrl,
      allowPrivateNetwork: options.allowPrivateReplica,
    });
    return { context: loaded.context, page: loaded.page, source: loaded.finalUrl, warnings: loaded.warnings };
  }
  const { context, page } = await host.newPage({ viewport: options.viewport, userAgent: options.userAgent });
  try {
    const resolved = path.resolve(options.replicaPath!);
    await page.goto(pathToFileURL(resolved).href, { timeout: options.timeoutMs, waitUntil: "load" });
    return { context, page, source: resolved, warnings: [] };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function runCompareReplica(host: ToolHost, options: CompareOptions): Promise<CompareResult> {
  validateCompareSources(options);
  const original: LoadedPage = await host.loadPage({ ...options, url: options.originalUrl });
  try {
    const replica = await loadReplicaPage(host, options);
    try {
      const warnings = [...original.warnings, ...replica.warnings];
      const [shotOriginal, shotReplica] = await Promise.all([
        captureForCompare(original.page, options, warnings),
        captureForCompare(replica.page, options, warnings),
      ]);
      const heightDivergence = Math.abs(shotOriginal.pageHeight - shotReplica.pageHeight) > shotOriginal.pageHeight * 0.02;
      if (heightDivergence) {
        warnings.push(`Page heights differ: original ${shotOriginal.pageHeight}px vs replica ${shotReplica.pageHeight}px. The global score compares only the overlapping region.`);
      }

      const diffPage = await original.context.newPage();
      const diff = await diffPage.evaluate(diffScreenshotsInPage, {
        imageA: `data:image/png;base64,${shotOriginal.data}`,
        imageB: `data:image/png;base64,${shotReplica.data}`,
        threshold: options.threshold,
        colorMetric: options.colorMetric,
        ignoreAntialiasing: options.ignoreAntialiasing,
        cellSizePx: 200,
        maxRegions: 12,
      });
      const matchPercent = diff.totalPixels ? Math.round((1 - diff.mismatchedPixels / diff.totalPixels) * 10_000) / 100 : 0;
      let worstRegions: CompareResult["worstRegions"] = diff.worstRegions;
      if (options.attributeRegions && worstRegions.length) {
        try {
          worstRegions = await attributeWorstRegions(
            original.page,
            replica.page,
            worstRegions,
            options.viewport,
            shotOriginal.pageHeight,
            shotReplica.pageHeight,
          );
        } catch (error) {
          warnings.push(`Region attribution failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      let sections: CompareResult["sections"];
      if (options.alignSections && heightDivergence) {
        try {
          const [originalLayout, replicaLayout] = await Promise.all([
            original.page.evaluate(extractLayoutInPage, { rootSelector: "body", maxDepth: 2, maxNodes: 120 }),
            replica.page.evaluate(extractLayoutInPage, { rootSelector: "body", maxDepth: 2, maxNodes: 120 }),
          ]);
          sections = await compareAlignedSections(
            diffPage,
            originalLayout.root,
            replicaLayout.root,
            { original: shotOriginal, replica: shotReplica },
            { threshold: options.threshold, colorMetric: options.colorMetric, ignoreAntialiasing: options.ignoreAntialiasing },
          );
        } catch (error) {
          warnings.push(`Per-section alignment failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      return {
        metadata: { originalUrl: original.finalUrl, replicaSource: replica.source, analyzedAt: new Date().toISOString() },
        viewport: options.viewport,
        original: { width: shotOriginal.width, height: shotOriginal.height },
        replica: { width: shotReplica.width, height: shotReplica.height },
        compared: { width: diff.width, height: diff.height },
        matchPercent,
        mismatchedPixels: diff.mismatchedPixels,
        aaPixels: diff.aaPixels,
        totalPixels: diff.totalPixels,
        worstRegions,
        ...(options.selfCheck ? { determinismCheck: { expected: 99.5, passed: matchPercent >= 99.5 } } : {}),
        ...(sections ? { sections } : {}),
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
