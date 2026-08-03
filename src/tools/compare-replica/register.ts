import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { CompareOptions } from "./run.js";
import type { CompareResult } from "./types.js";
import { errorResult, imageResult, navigationFields, textResult, viewportFields } from "../shared/server-utils.js";

export function registerCompareReplica(
  server: McpServer,
  analyzer: { compareReplica(options: CompareOptions): Promise<CompareResult> },
): void {
  server.registerTool(
    "compare_replica",
    {
      title: "Compare replica against original",
      description:
        "Deterministically capture an original and replica, run an anti-aliasing-tolerant perceptual diff, attribute worst regions to elements and style deltas, or self-check a page's noise floor.",
      inputSchema: {
        originalUrl: z.url().describe("Absolute http:// or https:// URL of the original website."),
        replicaUrl: z.string().min(1).max(2_000).optional().describe("URL of the replica. Provide this or replicaPath."),
        replicaPath: z.string().min(1).max(1_000).optional().describe("Absolute path to a local replica HTML file. Provide this or replicaUrl."),
        fullPage: z.boolean().default(true).describe("Compare the full page instead of only the viewport."),
        maxHeightPx: z.number().int().min(1_000).max(20_000).default(8_000).describe("Cap on the compared page height."),
        threshold: z.number().int().min(0).max(765).default(30).describe("Difference threshold. YIQ mode normalizes this legacy 0–765 scale."),
        colorMetric: z.enum(["rgbSum", "yiq"]).default("yiq").describe("Perceptual YIQ by default; rgbSum exactly reproduces the v0.9 metric."),
        ignoreAntialiasing: z.boolean().default(true).describe("Exclude detected anti-aliased edge pixels from mismatch counts."),
        attributeRegions: z.boolean().default(true).describe("Attribute worst regions to elements on both pages and report computed-style deltas."),
        selfCheck: z.boolean().default(false).describe("Compare the original with a second fresh load of itself; cannot be combined with a replica source."),
        alignSections: z.boolean().default(false).describe("When page heights diverge, also compare paired top-level sections."),
        allowPrivateReplica: z.boolean().default(true).describe("Allow localhost/private replica URLs."),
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
          colorMetric: input.colorMetric,
          ignoreAntialiasing: input.ignoreAntialiasing,
          attributeRegions: input.attributeRegions,
          selfCheck: input.selfCheck,
          alignSections: input.alignSections,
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
}
