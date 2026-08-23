import * as z from "zod/v4";
import { formatError } from "../../errors.js";
import {
  getToolDefinition,
  type ToolCost,
  type ToolName,
  type ToolSessionPolicy,
} from "../../tool-catalog.js";

export const viewportFields = {
  viewportWidth: z.number().int().min(320).max(3_840).default(1_440).describe("Browser viewport width in CSS pixels."),
  viewportHeight: z.number().int().min(320).max(3_840).default(900).describe("Browser viewport height in CSS pixels."),
};

export const navCoreFields = {
  timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000).describe("Navigation timeout in milliseconds."),
  waitUntil: z.enum(["domcontentloaded", "load", "networkidle"]).default("domcontentloaded").describe("Page lifecycle event to await before extraction."),
  userAgent: z.string().min(1).max(500).optional().describe("Optional browser user-agent override."),
  allowPrivateNetwork: z.boolean().default(false).describe("Allow localhost and private-network URLs. Enable only for trusted sites."),
};

export const navigationFields = {
  ...navCoreFields,
  autoScroll: z.boolean().default(true).describe("Scroll through the page before extraction to trigger lazy-rendered content."),
  maxScrolls: z.number().int().min(1).max(50).default(20).describe("Maximum viewport-sized scroll steps when autoScroll is enabled."),
};

export interface ToolGuidance {
  tool: ToolName;
  summary: string;
  nextTools: ToolName[];
  warnings: string[];
  cost: ToolCost;
  writesFiles: boolean;
  sessionPolicy: ToolSessionPolicy;
}

function resultWarnings(value: unknown): string[] {
  if (!value || typeof value !== "object" || !("warnings" in value)) return [];
  const warnings = (value as { warnings?: unknown }).warnings;
  return Array.isArray(warnings) ? warnings.filter((warning): warning is string => typeof warning === "string") : [];
}

export function buildToolGuidance(tool: ToolName, value: unknown): ToolGuidance {
  const definition = getToolDefinition(tool);
  return {
    tool,
    summary: `${definition.title} completed. ${definition.summary}`,
    nextTools: [...definition.nextTools],
    warnings: resultWarnings(value),
    cost: definition.cost,
    writesFiles: definition.writesFiles,
    sessionPolicy: definition.sessionPolicy,
  };
}

export function textResult(tool: ToolName, value: unknown) {
  const guidance = buildToolGuidance(tool, value);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent: { result: value, guidance },
  };
}

export function imageResult(tool: ToolName, value: unknown, images: Array<{ mimeType: string; data: string }>) {
  const guidance = buildToolGuidance(tool, value);
  return {
    content: [
      ...images.map((image) => ({ type: "image" as const, data: image.data, mimeType: image.mimeType })),
      { type: "text" as const, text: JSON.stringify(value, null, 2) },
    ],
    structuredContent: { result: value, guidance },
  };
}

export function errorResult(error: unknown) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: formatError(error) }],
  };
}
