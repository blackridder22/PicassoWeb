import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { AnimationOptions } from "./run.js";
import type { AnimationExtraction } from "./types.js";
import { toolContract } from "../../tool-contract.js";
import { errorResult, navigationFields, textResult, viewportFields } from "../shared/server-utils.js";

export function registerExtractAnimations(
  server: McpServer,
  analyzer: { extractAnimations(options: AnimationOptions): Promise<AnimationExtraction> },
): void {
  server.registerTool(
    "extract_animations",
    {
      ...toolContract("extract_animations"),
      inputSchema: {
        url: z.url().describe("Absolute http:// or https:// URL to analyze."),
        maxElements: z.number().int().min(100).max(10_000).default(2_500).describe("Maximum DOM elements to scan for motion styles."),
        includeScrollEffects: z.boolean().default(true).describe("Scroll the page and report elements whose motion styles change on reveal."),
        interactionStates: z.array(z.enum(["hover", "focus"])).max(2).default([]).describe("Reveal transition target values for these forced pseudo states."),
        maxWaapiAnimations: z.number().int().min(1).max(200).default(60).describe("Maximum live Web Animations records to return."),
        includeGeneratedCss: z.boolean().default(true).describe("Include paste-ready CSS for declared keyframes, animations, and transitions."),
        ...viewportFields,
        ...navigationFields,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        return textResult("extract_animations", await analyzer.extractAnimations({
          url: input.url,
          maxElements: input.maxElements,
          includeScrollEffects: input.includeScrollEffects,
          interactionStates: input.interactionStates,
          maxWaapiAnimations: input.maxWaapiAnimations,
          includeGeneratedCss: input.includeGeneratedCss,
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
