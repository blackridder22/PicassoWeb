import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { InspectRemoteOptions } from "./run.js";
import type { ComponentInspection } from "./types.js";
import { errorResult, navCoreFields, textResult, viewportFields } from "../shared/server-utils.js";

export function registerInspectComponent(
  server: McpServer,
  analyzer: { inspectComponent(options: InspectRemoteOptions): Promise<ComponentInspection> },
): void {
  server.registerTool(
    "inspect_component",
    {
      title: "Inspect website component",
      description:
        "X-ray elements targeted by CSS, accessible role/name, or text, including open shadow DOM and optional iframe scope. Returns computed styles, matched cascade rules, CSS variables, box-model quads, platform fonts, and descendant-aware interaction states.",
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to inspect."),
        selector: z.string().min(1).max(1_000).optional().describe("Playwright CSS selector; pierces open shadow DOM."),
        role: z.string().min(1).max(100).optional().describe("Accessible role, for example button or navigation."),
        roleName: z.string().min(1).max(500).optional().describe("Accessible name used with role targeting."),
        text: z.string().min(1).max(500).optional().describe("Visible text used with getByText targeting."),
        frameSelector: z.string().min(1).max(1_000).optional().describe("Optional iframe selector containing the target."),
        maxMatches: z.number().int().min(1).max(25).default(5).describe("Maximum matching elements to return in detail."),
        includeStates: z.boolean().default(true).describe("Capture :hover, :focus, and :active computed styles via CDP (Chromium)."),
        includeMatchedRules: z.boolean().default(true).describe("Include matched CSS rules, origins, and resolved custom properties."),
        includeBoxModel: z.boolean().default(true).describe("Include content, padding, border, and margin rectangles."),
        includePlatformFonts: z.boolean().default(true).describe("Include the platform fonts Chromium actually used."),
        ...viewportFields,
        ...navCoreFields,
        autoScroll: z.boolean().default(false).describe("Scroll before targeting. Defaults off for fast component inspection; a zero-match retry still checks lazy content."),
        maxScrolls: z.number().int().min(1).max(50).default(20).describe("Maximum scroll steps when scrolling is needed."),
      },
      outputSchema: { result: z.unknown() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await analyzer.inspectComponent({
          url: input.url,
          selector: input.selector,
          role: input.role,
          roleName: input.roleName,
          text: input.text,
          frameSelector: input.frameSelector,
          maxMatches: input.maxMatches,
          includeStates: input.includeStates,
          includeMatchedRules: input.includeMatchedRules,
          includeBoxModel: input.includeBoxModel,
          includePlatformFonts: input.includePlatformFonts,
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
}
