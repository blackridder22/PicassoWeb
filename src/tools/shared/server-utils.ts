import * as z from "zod/v4";
import { formatError } from "../../errors.js";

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

export function textResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent: { result: value },
  };
}

export function imageResult(value: unknown, images: Array<{ mimeType: string; data: string }>) {
  return {
    content: [
      ...images.map((image) => ({ type: "image" as const, data: image.data, mimeType: image.mimeType })),
      { type: "text" as const, text: JSON.stringify(value, null, 2) },
    ],
    structuredContent: { result: value },
  };
}

export function errorResult(error: unknown) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: formatError(error) }],
  };
}
