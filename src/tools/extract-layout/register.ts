import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { LayoutOptions } from "./run.js";
import type { LayoutExtraction } from "./types.js";
import { errorResult, navigationFields, textResult, viewportFields } from "../shared/server-utils.js";

export function registerExtractLayout(
  server: McpServer,
  analyzer: { extractLayout(options: LayoutOptions): Promise<LayoutExtraction> },
): void {
  server.registerTool(
    "extract_layout",
    {
      title: "Extract website layout tree",
      description:
        "Return a breadth-first layout tree with section labels, scroll containers, sticky/fixed positioning, stacking contexts, clipped rectangles, and grid/flex item detail.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to analyze."),
        rootSelector: z.string().min(1).max(1_000).default("body").describe("Selector for the subtree root."),
        maxDepth: z.number().int().min(1).max(20).default(8).describe("Maximum tree depth to descend."),
        maxNodes: z.number().int().min(10).max(4_000).default(400).describe("Maximum nodes to include, consumed breadth-first."),
        ...viewportFields,
        ...navigationFields,
      },
      outputSchema: { result: z.unknown() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        return textResult(await analyzer.extractLayout({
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
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
