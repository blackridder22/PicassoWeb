import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { DesignAnalyzer } from "./analyzer.js";
import { buildServerInstructions, isToolEnabled, isToolProfile, type ToolProfile } from "./tool-catalog.js";
import { toolContract } from "./tool-contract.js";
import { registerCompareReplica } from "./tools/compare-replica/register.js";
import { registerExtractAnimations } from "./tools/extract-animations/register.js";
import { registerExtractLayout } from "./tools/extract-layout/register.js";
import { registerInspectComponent } from "./tools/inspect-component/register.js";
import {
  errorResult,
  imageResult,
  navigationFields,
  navCoreFields,
  textResult,
  viewportFields,
} from "./tools/shared/server-utils.js";

const extractionFields = {
  maxElements: z.number().int().min(100).max(10_000).default(2_500).describe("Maximum DOM elements to analyze."),
  maxComponentExamples: z.number().int().min(1).max(10).default(3).describe("Example selectors returned for each component type."),
  includeHidden: z.boolean().default(false).describe("Include elements hidden by CSS or layout."),
};

const packageMetadata = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};
export const PICASSOWEB_VERSION = packageMetadata.version;

export interface CreateServerOptions {
  toolProfile?: ToolProfile;
}

export function createServer(analyzer = new DesignAnalyzer(), options: CreateServerOptions = {}): {
  server: McpServer;
  close: () => Promise<void>;
} {
  const toolProfile = options.toolProfile ?? "full";
  if (!isToolProfile(toolProfile)) {
    throw new Error(`Invalid PicassoWeb tool profile '${String(toolProfile)}'. Use 'workflow' or 'full'.`);
  }
  const server = new McpServer(
    {
      name: "picassoweb-mcp",
      version: PICASSOWEB_VERSION,
    },
    { instructions: buildServerInstructions(toolProfile) },
  );

  if (isToolEnabled("analyze_site", toolProfile)) server.registerTool(
    "analyze_site",
    {
      ...toolContract("analyze_site"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to analyze."),
        ...viewportFields,
        ...extractionFields,
        ...navigationFields,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (input) => {
      try {
        const result = await analyzer.analyzeSite({
          url: input.url,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          maxElements: input.maxElements,
          maxComponentExamples: input.maxComponentExamples,
          includeHidden: input.includeHidden,
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        return textResult("analyze_site", result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("analyze_html", toolProfile)) server.registerTool(
    "analyze_html",
    {
      ...toolContract("analyze_html"),
      inputSchema: {
        html: z.string().min(1).max(5_000_000).describe("HTML document or fragment to render."),
        css: z.string().max(5_000_000).optional().describe("Optional CSS to inject into the document."),
        baseUrl: z.url().optional().describe("Optional base URL used to resolve relative assets."),
        timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
        ...viewportFields,
        ...extractionFields,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const result = await analyzer.analyzeHtml({
          html: input.html,
          css: input.css,
          baseUrl: input.baseUrl,
          timeoutMs: input.timeoutMs,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          maxElements: input.maxElements,
          maxComponentExamples: input.maxComponentExamples,
          includeHidden: input.includeHidden,
        });
        return textResult("analyze_html", result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("inspect_component", toolProfile)) registerInspectComponent(server, analyzer);

  if (isToolEnabled("capture_screenshot", toolProfile)) server.registerTool(
    "capture_screenshot",
    {
      ...toolContract("capture_screenshot"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to capture."),
        mode: z.enum(["viewport", "fullPage", "element"]).default("viewport").describe("What to capture."),
        selector: z.string().min(1).max(1_000).optional().describe("CSS selector, required when mode is 'element'."),
        outputPath: z.string().min(1).max(1_000).optional().describe("Absolute file path to also save the image to."),
        maxHeightPx: z.number().int().min(1_000).max(20_000).default(8_000).describe("Full-page captures taller than this are clipped."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.captureScreenshot({
          url: input.url,
          mode: input.mode,
          selector: input.selector,
          outputPath: input.outputPath,
          maxHeightPx: input.maxHeightPx,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        const { data, ...meta } = result;
        return imageResult("capture_screenshot", meta, [{ mimeType: result.mimeType, data }]);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("extract_assets", toolProfile)) server.registerTool(
    "extract_assets",
    {
      ...toolContract("extract_assets"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to extract assets from."),
        outputDir: z.string().min(1).max(1_000).describe("Absolute directory to write an 'assets/' folder and manifest.json into."),
        types: z
          .array(z.enum(["image", "svg", "font", "video", "favicon", "background"]))
          .default([])
          .describe("Asset types to include. Empty means all."),
        maxAssets: z.number().int().min(1).max(2_000).default(200).describe("Maximum unique assets to download."),
        maxBytesPerAsset: z.number().int().min(1_000).max(50_000_000).default(5_000_000).describe("Skip assets larger than this."),
        maxSvgBytes: z.number().int().min(1_000).max(1_000_000).default(100_000).describe("Skip inline SVGs larger than this."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.extractAssets({
          url: input.url,
          outputDir: input.outputDir,
          types: input.types,
          maxAssets: input.maxAssets,
          maxBytesPerAsset: input.maxBytesPerAsset,
          maxSvgBytes: input.maxSvgBytes,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        return textResult("extract_assets", result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("extract_animations", toolProfile)) registerExtractAnimations(server, analyzer);

  if (isToolEnabled("extract_layout", toolProfile)) registerExtractLayout(server, analyzer);

  if (isToolEnabled("clone_section", toolProfile)) server.registerTool(
    "clone_section",
    {
      ...toolContract("clone_section"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to clone from."),
        selector: z.string().min(1).max(1_000).describe("CSS selector for the section to clone."),
        outputDir: z.string().min(1).max(1_000).optional().describe("Absolute directory to download the section's assets into (URLs are rewritten to relative paths)."),
        includeScreenshot: z.boolean().default(true).describe("Include a screenshot of the cloned section."),
        maxAssets: z.number().int().min(1).max(2_000).default(200).describe("Maximum assets to download when outputDir is set."),
        maxBytesPerAsset: z.number().int().min(1_000).max(50_000_000).default(5_000_000).describe("Skip assets larger than this."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.cloneSection({
          url: input.url,
          selector: input.selector,
          outputDir: input.outputDir,
          includeScreenshot: input.includeScreenshot,
          maxAssets: input.maxAssets,
          maxBytesPerAsset: input.maxBytesPerAsset,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        if (result.screenshot) {
          const { screenshot, ...rest } = result;
          return imageResult("clone_section", rest, [screenshot]);
        }
        return textResult("clone_section", result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("capture_interactions", toolProfile)) server.registerTool(
    "capture_interactions",
    {
      ...toolContract("capture_interactions"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to explore."),
        maxTriggers: z.number().int().min(1).max(20).default(8).describe("Maximum interactive triggers to operate."),
        outputDir: z.string().min(1).max(1_000).optional().describe("Absolute directory to save per-interaction screenshots into."),
        maxInlineScreenshots: z.number().int().min(0).max(6).default(3).describe("How many revealed-UI screenshots to return inline as images."),
        settleMs: z.number().int().min(100).max(3_000).default(500).describe("Wait after each trigger for the revealed UI to settle."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.captureInteractions({
          url: input.url,
          maxTriggers: input.maxTriggers,
          outputDir: input.outputDir,
          maxInlineScreenshots: input.maxInlineScreenshots,
          settleMs: input.settleMs,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        const inlineImages = result.interactions
          .map((interaction) => interaction.screenshot)
          .filter((shot): shot is { mimeType: string; data: string } => Boolean(shot));
        const sanitized = {
          ...result,
          interactions: result.interactions.map(({ screenshot, ...rest }) => ({ ...rest, hasInlineScreenshot: Boolean(screenshot) })),
        };
        return inlineImages.length
          ? imageResult("capture_interactions", sanitized, inlineImages)
          : textResult("capture_interactions", sanitized);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("extract_responsive", toolProfile)) server.registerTool(
    "extract_responsive",
    {
      ...toolContract("extract_responsive"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to analyze."),
        widths: z
          .array(z.number().int().min(320).max(3_840))
          .min(1)
          .max(6)
          .default([390, 768, 1280])
          .describe("Viewport widths to capture layout at."),
        outputDir: z.string().min(1).max(1_000).optional().describe("Absolute directory to save per-width screenshots into."),
        maxDepth: z.number().int().min(1).max(20).default(6).describe("Maximum layout-tree depth per viewport."),
        maxNodes: z.number().int().min(10).max(4_000).default(250).describe("Maximum layout nodes per viewport."),
        maxHeightPx: z.number().int().min(1_000).max(20_000).default(8_000).describe("Screenshots taller than this are clipped."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.extractResponsive({
          url: input.url,
          widths: input.widths,
          outputDir: input.outputDir,
          maxDepth: input.maxDepth,
          maxNodes: input.maxNodes,
          maxHeightPx: input.maxHeightPx,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        return textResult("extract_responsive", result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("compare_replica", toolProfile)) registerCompareReplica(server, analyzer);

  if (isToolEnabled("create_replication_kit", toolProfile)) server.registerTool(
    "create_replication_kit",
    {
      ...toolContract("create_replication_kit"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to build the kit for."),
        outputDir: z.string().min(1).max(1_000).describe("Absolute directory to write the kit into."),
        includeMobile: z.boolean().default(true).describe("Also capture a mobile-viewport screenshot and layout tree."),
        mobileViewportWidth: z.number().int().min(320).max(1_024).default(390).describe("Mobile capture width."),
        mobileViewportHeight: z.number().int().min(480).max(1_600).default(844).describe("Mobile capture height."),
        maxElements: z.number().int().min(100).max(10_000).default(2_500).describe("Maximum DOM elements to analyze."),
        maxAssets: z.number().int().min(1).max(2_000).default(200).describe("Maximum unique assets to download."),
        maxBytesPerAsset: z.number().int().min(1_000).max(50_000_000).default(5_000_000).describe("Skip assets larger than this."),
        maxSvgBytes: z.number().int().min(1_000).max(1_000_000).default(100_000).describe("Skip inline SVGs larger than this."),
        maxHeightPx: z.number().int().min(1_000).max(20_000).default(8_000).describe("Full-page screenshots taller than this are clipped."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.createReplicationKit({
          url: input.url,
          outputDir: input.outputDir,
          includeMobile: input.includeMobile,
          mobileViewportWidth: input.mobileViewportWidth,
          mobileViewportHeight: input.mobileViewportHeight,
          maxElements: input.maxElements,
          maxAssets: input.maxAssets,
          maxBytesPerAsset: input.maxBytesPerAsset,
          maxSvgBytes: input.maxSvgBytes,
          maxHeightPx: input.maxHeightPx,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        if (result.screenshot) {
          const { screenshot, ...rest } = result;
          return imageResult("create_replication_kit", rest, [screenshot]);
        }
        return textResult("create_replication_kit", result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("capture_motion", toolProfile)) server.registerTool(
    "capture_motion",
    {
      ...toolContract("capture_motion"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to capture motion from."),
        trigger: z
          .enum(["load", "scroll", "hover", "click"])
          .default("load")
          .describe("What starts the motion: page load (reloads and samples immediately), scrolling, or hover/click on a selector."),
        selector: z.string().min(1).max(1_000).optional().describe("Required for hover/click; optional scroll target for the scroll trigger."),
        samples: z.number().int().min(2).max(24).default(8).describe("Number of frames to capture."),
        intervalMs: z.number().int().min(100).max(2_000).default(250).describe("Target milliseconds between frames."),
        trackSelectors: z
          .array(z.string().min(1).max(1_000))
          .max(20)
          .default([])
          .describe("Extra elements whose computed transform/opacity/filter/clip-path are sampled at every frame."),
        maxTrackedElements: z.number().int().min(1).max(30).default(12).describe("Cap on elements sampled for numeric motion curves."),
        maxAnimations: z.number().int().min(1).max(200).default(60).describe("Cap on Web Animations API entries returned."),
        outputDir: z.string().min(1).max(1_000).optional().describe("Absolute directory to save all frames into as motion-frame-N.jpg."),
        maxInlineFrames: z.number().int().min(0).max(10).default(6).describe("How many frames to return inline as images."),
        ...viewportFields,
        ...navCoreFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.captureMotion({
          url: input.url,
          trigger: input.trigger,
          selector: input.selector,
          samples: input.samples,
          intervalMs: input.intervalMs,
          trackSelectors: input.trackSelectors,
          maxTrackedElements: input.maxTrackedElements,
          maxAnimations: input.maxAnimations,
          outputDir: input.outputDir,
          maxInlineFrames: input.maxInlineFrames,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
        });
        const inlineImages = result.frames
          .map((frame) => frame.screenshot)
          .filter((shot): shot is { mimeType: string; data: string } => Boolean(shot));
        const sanitized = {
          ...result,
          frames: result.frames.map(({ screenshot, ...rest }) => ({ ...rest, hasInlineScreenshot: Boolean(screenshot) })),
        };
        return inlineImages.length
          ? imageResult("capture_motion", sanitized, inlineImages)
          : textResult("capture_motion", sanitized);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  if (isToolEnabled("crawl_site", toolProfile)) server.registerTool(
    "crawl_site",
    {
      ...toolContract("crawl_site"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// start URL; same-origin links are crawled from here."),
        maxPages: z.number().int().min(1).max(15).default(5).describe("Maximum pages to load, start page and failed loads included."),
        maxDepth: z.number().int().min(0).max(5).default(2).describe("Maximum link depth from the start URL."),
        includePatterns: z
          .array(z.string().min(1).max(200))
          .max(20)
          .default([])
          .describe("Glob patterns ('*' wildcard) a path must match to be crawled. Empty means all paths."),
        excludePatterns: z
          .array(z.string().min(1).max(200))
          .max(20)
          .default([])
          .describe("Glob patterns for paths to skip. Exclude wins over include."),
        stripQuery: z.boolean().default(true).describe("Treat URLs differing only by query string as the same page."),
        maxLinksPerPage: z.number().int().min(10).max(500).default(150).describe("Links harvested per page."),
        maxElementsPerPage: z.number().int().min(100).max(5_000).default(1_200).describe("DOM elements analyzed per page (lighter than analyze_site)."),
        outputDir: z
          .string()
          .min(1)
          .max(1_000)
          .optional()
          .describe("Absolute directory: writes crawl/pages/<slug>/design.json + layout.json (+ viewport.jpg), crawl/site.json, and crawl/SITE.md."),
        includeScreenshots: z.boolean().default(true).describe("With outputDir, save a viewport screenshot per page."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.crawlSite({
          url: input.url,
          maxPages: input.maxPages,
          maxDepth: input.maxDepth,
          includePatterns: input.includePatterns,
          excludePatterns: input.excludePatterns,
          stripQuery: input.stripQuery,
          maxLinksPerPage: input.maxLinksPerPage,
          maxElementsPerPage: input.maxElementsPerPage,
          outputDir: input.outputDir,
          includeScreenshots: input.includeScreenshots,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        return textResult("crawl_site", result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return {
    server,
    close: () => analyzer.close(),
  };
}
