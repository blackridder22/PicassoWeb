import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import { DesignAnalyzer } from "./analyzer.js";
import { formatError } from "./errors.js";

const viewportFields = {
  viewportWidth: z.number().int().min(320).max(3_840).default(1_440).describe("Browser viewport width in CSS pixels."),
  viewportHeight: z.number().int().min(320).max(3_840).default(900).describe("Browser viewport height in CSS pixels."),
};

const extractionFields = {
  maxElements: z.number().int().min(100).max(10_000).default(2_500).describe("Maximum DOM elements to analyze."),
  maxComponentExamples: z.number().int().min(1).max(10).default(3).describe("Example selectors returned for each component type."),
  includeHidden: z.boolean().default(false).describe("Include elements hidden by CSS or layout."),
};

const navCoreFields = {
  timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000).describe("Navigation timeout in milliseconds."),
  waitUntil: z.enum(["domcontentloaded", "load", "networkidle"]).default("domcontentloaded").describe("Page lifecycle event to await before extraction."),
  userAgent: z.string().min(1).max(500).optional().describe("Optional browser user-agent override."),
  allowPrivateNetwork: z.boolean().default(false).describe("Allow localhost and private-network URLs. Enable only for trusted sites."),
};

const navigationFields = {
  ...navCoreFields,
  autoScroll: z.boolean().default(true).describe("Scroll through the page before extraction to trigger lazy-rendered content."),
  maxScrolls: z.number().int().min(1).max(50).default(20).describe("Maximum viewport-sized scroll steps when autoScroll is enabled."),
};

function textResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent: { result: value },
  };
}

function imageResult(value: unknown, images: Array<{ mimeType: string; data: string }>) {
  return {
    content: [
      ...images.map((image) => ({ type: "image" as const, data: image.data, mimeType: image.mimeType })),
      { type: "text" as const, text: JSON.stringify(value, null, 2) },
    ],
    structuredContent: { result: value },
  };
}

function errorResult(error: unknown) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: formatError(error) }],
  };
}

export function createServer(analyzer = new DesignAnalyzer()): {
  server: McpServer;
  close: () => Promise<void>;
} {
  const server = new McpServer({
    name: "picassoweb-mcp",
    version: "0.9.0",
  });

  server.registerTool(
    "analyze_site",
    {
      title: "Analyze website design",
      description:
        "Open a website in Chromium and extract its computed color palette, typography, CSS variables, spacing/radius/shadow primitives, and reusable component families.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to analyze."),
        ...viewportFields,
        ...extractionFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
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
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "analyze_html",
    {
      title: "Analyze HTML and CSS",
      description:
        "Render supplied HTML and optional CSS in Chromium, then extract the same design system data as analyze_site. Useful for generated markup, offline pages, and tests.",
      inputSchema: {
        html: z.string().min(1).max(5_000_000).describe("HTML document or fragment to render."),
        css: z.string().max(5_000_000).optional().describe("Optional CSS to inject into the document."),
        baseUrl: z.url().optional().describe("Optional base URL used to resolve relative assets."),
        timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
        ...viewportFields,
        ...extractionFields,
      },
      outputSchema: { result: z.unknown() },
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
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "inspect_component",
    {
      title: "Inspect website component",
      description:
        "Inspect elements matching a CSS selector on a live website. Returns bounds, selected computed styles, attributes, pseudo-elements, child structure, and a bounded HTML sample.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to inspect."),
        selector: z.string().min(1).max(1_000).describe("CSS selector for the component, for example '.pricing-card' or 'header nav'."),
        maxMatches: z.number().int().min(1).max(25).default(5).describe("Maximum matching elements to return in detail."),
        includeStates: z.boolean().default(true).describe("Capture :hover, :focus, and :active computed styles via CDP (Chromium)."),
        ...viewportFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (input) => {
      try {
        const result = await analyzer.inspectComponent({
          url: input.url,
          selector: input.selector,
          maxMatches: input.maxMatches,
          includeStates: input.includeStates,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "capture_screenshot",
    {
      title: "Capture website screenshot",
      description:
        "Open a website in Chromium and return a screenshot the agent can look at: the viewport, the full page, or a single element by selector. Optionally saves the image to disk.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to capture."),
        mode: z.enum(["viewport", "fullPage", "element"]).default("viewport").describe("What to capture."),
        selector: z.string().min(1).max(1_000).optional().describe("CSS selector, required when mode is 'element'."),
        outputPath: z.string().min(1).max(1_000).optional().describe("Absolute file path to also save the image to."),
        maxHeightPx: z.number().int().min(1_000).max(20_000).default(8_000).describe("Full-page captures taller than this are clipped."),
        ...viewportFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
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
        return imageResult(meta, [{ mimeType: result.mimeType, data }]);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "extract_assets",
    {
      title: "Extract website assets",
      description:
        "Download the real images, background images, inline SVG icons/logos, videos, favicons, and web fonts a website uses into a local folder, with a manifest.json mapping each file to where it appears. Lets a replica reuse the exact original assets instead of re-drawing them.",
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
      outputSchema: { result: z.unknown() },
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
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "extract_animations",
    {
      title: "Extract website animations",
      description:
        "Extract a website's motion design: @keyframes definitions, per-element animation and transition settings, detected animation libraries (GSAP, Framer Motion, AOS, Lottie, CSS scroll-driven), and scroll-triggered reveal effects captured by comparing styles before and after scrolling.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to analyze."),
        maxElements: z.number().int().min(100).max(10_000).default(2_500).describe("Maximum DOM elements to scan for motion styles."),
        includeScrollEffects: z.boolean().default(true).describe("Scroll the page and report elements whose motion styles change on reveal."),
        ...viewportFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.extractAnimations({
          url: input.url,
          maxElements: input.maxElements,
          includeScrollEffects: input.includeScrollEffects,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "extract_layout",
    {
      title: "Extract website layout tree",
      description:
        "Return a simplified DOM tree of a page (or a subtree) with only layout-relevant computed styles per node (flex/grid, sizing, spacing, positioning) and section labels. Shows how the page is structured, not just its tokens.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to analyze."),
        rootSelector: z.string().min(1).max(1_000).default("body").describe("Selector for the subtree root."),
        maxDepth: z.number().int().min(1).max(20).default(8).describe("Maximum tree depth to descend."),
        maxNodes: z.number().int().min(10).max(4_000).default(400).describe("Maximum nodes to include."),
        ...viewportFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.extractLayout({
          url: input.url,
          rootSelector: input.rootSelector,
          maxDepth: input.maxDepth,
          maxNodes: input.maxNodes,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "clone_section",
    {
      title: "Clone a website section",
      description:
        "Return a self-contained copy of one section: cleaned HTML (scripts/handlers stripped, inline SVG preserved), scoped CSS matching that subtree plus the @keyframes/@font-face it depends on, its assets, and a screenshot. With outputDir the assets are downloaded and URLs rewritten to relative paths, yielding a snippet that renders standalone.",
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
      outputSchema: { result: z.unknown() },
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
          return imageResult(rest, [screenshot]);
        }
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "capture_interactions",
    {
      title: "Capture hidden interactive UI",
      description:
        "Find and operate interactive triggers (hamburger menus, dropdowns, modals, tabs, accordions), then capture what they reveal: the revealed elements' selectors, bounds, HTML samples, and screenshots taken while the UI is open. Surfaces the parts of a design that never appear in a static extraction.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to explore."),
        maxTriggers: z.number().int().min(1).max(20).default(8).describe("Maximum interactive triggers to operate."),
        outputDir: z.string().min(1).max(1_000).optional().describe("Absolute directory to save per-interaction screenshots into."),
        maxInlineScreenshots: z.number().int().min(0).max(6).default(3).describe("How many revealed-UI screenshots to return inline as images."),
        settleMs: z.number().int().min(100).max(3_000).default(500).describe("Wait after each trigger for the revealed UI to settle."),
        ...viewportFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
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
        return inlineImages.length ? imageResult(sanitized, inlineImages) : textResult(sanitized);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "extract_responsive",
    {
      title: "Extract responsive behavior",
      description:
        "Extract how a website adapts across screen sizes: its breakpoints derived from @media rules, a summary of each media query (condition, rule count, sample selectors), and a layout tree captured at each requested viewport width. With outputDir, also saves a screenshot per width.",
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
      outputSchema: { result: z.unknown() },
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
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "compare_replica",
    {
      title: "Compare replica against original",
      description:
        "Screenshot the original website and a replica (local file or URL) at the same viewport with animations frozen, then pixel-diff them. Returns a match percentage, the worst-matching regions with coordinates, and a visual diff image. Use in a loop: build, compare, fix the worst regions, repeat.",
      inputSchema: {
        originalUrl: z.url().describe("Absolute http:// or https:// URL of the original website."),
        replicaUrl: z.string().min(1).max(2_000).optional().describe("URL of the replica, e.g. http://localhost:5173. Provide this or replicaPath."),
        replicaPath: z.string().min(1).max(1_000).optional().describe("Absolute path to a local replica HTML file. Provide this or replicaUrl."),
        fullPage: z.boolean().default(true).describe("Compare the full page instead of only the viewport."),
        maxHeightPx: z.number().int().min(1_000).max(20_000).default(8_000).describe("Cap on the compared page height."),
        threshold: z.number().int().min(0).max(765).default(30).describe("Per-pixel RGB delta (sum of channel differences) above which a pixel counts as mismatched."),
        allowPrivateReplica: z.boolean().default(true).describe("Allow localhost/private replica URLs (the usual case for a dev server)."),
        ...viewportFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.compareReplica({
          originalUrl: input.originalUrl,
          replicaUrl: input.replicaUrl,
          replicaPath: input.replicaPath,
          fullPage: input.fullPage,
          maxHeightPx: input.maxHeightPx,
          threshold: input.threshold,
          allowPrivateReplica: input.allowPrivateReplica,
          timeoutMs: input.timeoutMs,
          waitUntil: input.waitUntil,
          viewport: { width: input.viewportWidth, height: input.viewportHeight },
          userAgent: input.userAgent,
          allowPrivateNetwork: input.allowPrivateNetwork,
          autoScroll: input.autoScroll,
          maxScrolls: input.maxScrolls,
        });
        if (result.diffImage) {
          const { diffImage, ...rest } = result;
          return imageResult(rest, [diffImage]);
        }
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "create_replication_kit",
    {
      title: "Create a full replication kit",
      description:
        "One-shot capture of everything needed to replicate a website, written to a local folder: desktop + mobile screenshots, downloaded assets with manifest, design.json (tokens/colors/typography), layout.json (desktop + mobile trees), animations.json, and a REPLICATE.md guide. Loads the page once, so it is much faster than calling the individual tools separately.",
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
      outputSchema: { result: z.unknown() },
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
          return imageResult(rest, [screenshot]);
        }
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "capture_motion",
    {
      title: "Capture motion over time",
      description:
        "Capture how a page actually moves: a frame-strip of screenshots sampled over time after load, scroll, hover, or click, the Web Animations API inventory (element.animate/CSS animation/transition keyframes, timing, easing, play state), and per-frame numeric transform/opacity curves for animated elements. Catches JS-driven motion (GSAP, Framer Motion) that extract_animations cannot see statically.",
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
      outputSchema: { result: z.unknown() },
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
        return inlineImages.length ? imageResult(sanitized, inlineImages) : textResult(sanitized);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "crawl_site",
    {
      title: "Crawl a site's design system",
      description:
        "Crawl same-origin pages breadth-first from a start URL and merge each page's design analysis into a site-wide design system: colors, fonts, and CSS variables shared across pages versus unique to one page, plus a page inventory with section outlines. With outputDir, writes per-page design/layout JSON and screenshots plus a SITE.md guide naming the pages worth replicating individually.",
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
      outputSchema: { result: z.unknown() },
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
        return textResult(result);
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
