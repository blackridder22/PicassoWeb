import * as z from "zod/v4";
import { TOOL_NAMES, type ToolName } from "./tool-catalog.js";

const toolNameSchema = z.enum(TOOL_NAMES);
const warningsSchema = z.array(z.string()).describe("Non-fatal limitations or incomplete evidence from this run.");
const looseObjectSchema = z.object({}).passthrough();
const looseObjectListSchema = z.array(looseObjectSchema);

const toolMetadataSchema = z
  .object({
    requestedUrl: z.string(),
    finalUrl: z.string(),
    title: z.string(),
    analyzedAt: z.string(),
  })
  .passthrough();

const siteAnalysisSchema = z
  .object({
    metadata: toolMetadataSchema,
    colors: looseObjectListSchema,
    typography: looseObjectSchema,
    components: looseObjectListSchema,
    tokens: looseObjectListSchema,
    primitives: looseObjectSchema,
    warnings: warningsSchema,
  })
  .passthrough();

const screenshotResultSchema = z
  .object({
    metadata: toolMetadataSchema,
    mode: z.enum(["viewport", "fullPage", "element"]),
    mimeType: z.string(),
    bytes: z.number().int().nonnegative(),
    savedPath: z.string().optional(),
    selector: z.string().optional(),
    warnings: warningsSchema,
  })
  .passthrough()
  .describe("Screenshot metadata; binary data is returned as MCP image content.");

const assetExtractionSchema = z
  .object({
    metadata: toolMetadataSchema,
    outputDir: z.string(),
    assets: looseObjectListSchema,
    inlineSvgs: looseObjectListSchema,
    skipped: looseObjectListSchema,
    warnings: warningsSchema,
  })
  .passthrough();

const componentInspectionSchema = z
  .object({
    metadata: toolMetadataSchema,
    selector: z.string(),
    matches: z.number().int().nonnegative(),
    elements: looseObjectListSchema,
    warnings: warningsSchema,
  })
  .passthrough();

const animationExtractionSchema = z
  .object({
    metadata: toolMetadataSchema,
    keyframes: looseObjectListSchema,
    animatedElements: looseObjectListSchema,
    scrollReveals: looseObjectListSchema,
    libraries: looseObjectListSchema,
    waapiAnimations: looseObjectListSchema.optional(),
    stateTransitions: looseObjectListSchema.optional(),
    generatedCss: z.string().optional(),
    warnings: warningsSchema,
  })
  .passthrough();

const layoutExtractionSchema = z
  .object({
    metadata: toolMetadataSchema,
    root: looseObjectSchema.nullable(),
    nodeCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    warnings: warningsSchema,
  })
  .passthrough();

const sectionCloneSchema = z
  .object({
    metadata: toolMetadataSchema,
    selector: z.string(),
    html: z.string(),
    css: z.string(),
    assets: looseObjectListSchema,
    assetRefs: looseObjectListSchema,
    warnings: warningsSchema,
  })
  .passthrough()
  .describe("Portable section package; any screenshot is returned as MCP image content.");

const interactionCaptureSchema = z
  .object({
    metadata: toolMetadataSchema,
    triggersFound: z.number().int().nonnegative(),
    interactions: looseObjectListSchema,
    warnings: warningsSchema,
  })
  .passthrough();

const responsiveExtractionSchema = z
  .object({
    metadata: toolMetadataSchema,
    breakpoints: z.array(z.number()),
    mediaQueries: looseObjectListSchema,
    viewports: looseObjectListSchema,
    warnings: warningsSchema,
  })
  .passthrough();

const compareReplicaSchema = z
  .object({
    metadata: looseObjectSchema,
    viewport: looseObjectSchema,
    original: looseObjectSchema,
    replica: looseObjectSchema,
    compared: looseObjectSchema,
    matchPercent: z.number(),
    mismatchedPixels: z.number().int().nonnegative(),
    aaPixels: z.number().int().nonnegative().optional(),
    totalPixels: z.number().int().nonnegative(),
    worstRegions: looseObjectListSchema,
    determinismCheck: looseObjectSchema.optional(),
    sections: looseObjectListSchema.optional(),
    warnings: warningsSchema,
  })
  .passthrough()
  .describe("Visual metrics; the diff is returned as MCP image content.");

const replicationKitSchema = z
  .object({
    metadata: toolMetadataSchema,
    outputDir: z.string(),
    files: z.array(z.string()),
    summary: looseObjectSchema,
    warnings: warningsSchema,
  })
  .passthrough()
  .describe("Replication-kit paths and summary; the preview is returned as MCP image content.");

const motionCaptureSchema = z
  .object({
    metadata: toolMetadataSchema,
    trigger: looseObjectSchema,
    animations: looseObjectListSchema,
    frames: looseObjectListSchema,
    trackedElements: looseObjectListSchema,
    warnings: warningsSchema,
  })
  .passthrough()
  .describe("Observed motion data; frame images are returned as MCP image content.");

const crawlResultSchema = z
  .object({
    metadata: looseObjectSchema,
    pagesCrawled: z.number().int().nonnegative(),
    maxDepthReached: z.number().int().nonnegative(),
    pages: looseObjectListSchema,
    skipped: looseObjectListSchema,
    designSystem: looseObjectSchema,
    outputDir: z.string().optional(),
    files: z.array(z.string()),
    warnings: warningsSchema,
  })
  .passthrough();

const TOOL_RESULT_SCHEMAS = {
  analyze_site: siteAnalysisSchema,
  analyze_html: siteAnalysisSchema,
  inspect_component: componentInspectionSchema,
  capture_screenshot: screenshotResultSchema,
  extract_assets: assetExtractionSchema,
  extract_animations: animationExtractionSchema,
  extract_layout: layoutExtractionSchema,
  clone_section: sectionCloneSchema,
  capture_interactions: interactionCaptureSchema,
  extract_responsive: responsiveExtractionSchema,
  compare_replica: compareReplicaSchema,
  create_replication_kit: replicationKitSchema,
  capture_motion: motionCaptureSchema,
  crawl_site: crawlResultSchema,
} satisfies Record<ToolName, z.ZodType>;

function guidanceSchemaFor<const Name extends ToolName>(toolName: Name) {
  return z.object({
    tool: z.literal(toolName),
    summary: z.string().min(1),
    nextTools: z.array(toolNameSchema).describe("Candidate follow-ups; do not call them automatically or in parallel."),
    warnings: warningsSchema,
    cost: z.enum(["light", "standard", "heavy"]),
    writesFiles: z.boolean(),
    sessionPolicy: z.enum(["offline-document", "single-url", "multi-viewport", "dual-page", "site-crawl"]),
  });
}

/** Return the compact, top-level output contract expected by McpServer. */
export function toolOutputShape<const Name extends ToolName>(toolName: Name) {
  return {
    result: TOOL_RESULT_SCHEMAS[toolName],
    guidance: guidanceSchemaFor(toolName),
  };
}
