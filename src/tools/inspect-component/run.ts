import type { ElementHandle } from "playwright";
import { autoScrollPage, waitForFonts } from "../../analyzer.js";
import type { WaitUntil } from "../../browser.js";
import { UserFacingError } from "../../errors.js";
import type { ToolHost } from "../shared/host.js";
import { INSPECT_STYLE_PROPS } from "../shared/style-props.js";
import { enrichInspectedElements } from "./cdp.js";
import { inspectElementInPage } from "./extractor.js";
import { buildTargetLocator, targetingMode, targetingModeCount } from "./targeting.js";
import type { ComponentInspection } from "./types.js";

export interface InspectRemoteOptions {
  url: string;
  selector?: string | undefined;
  role?: string | undefined;
  roleName?: string | undefined;
  text?: string | undefined;
  frameSelector?: string | undefined;
  maxMatches: number;
  includeStates: boolean;
  includeMatchedRules: boolean;
  includeBoxModel: boolean;
  includePlatformFonts: boolean;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

export function validateInspectOptions(options: Pick<InspectRemoteOptions, "selector" | "role" | "roleName" | "text">): void {
  if (targetingModeCount(options) !== 1) {
    throw new UserFacingError("Provide exactly one targeting mode: selector, role, or text.");
  }
  if (options.roleName && !options.role) {
    throw new UserFacingError("roleName requires role targeting.");
  }
}

function targetLabel(options: InspectRemoteOptions): string {
  if (options.selector) return options.selector;
  if (options.role) return options.roleName ? `role=${options.role}[name="${options.roleName}"]` : `role=${options.role}`;
  return `text=${options.text ?? ""}`;
}

export async function runInspectComponent(host: ToolHost, options: InspectRemoteOptions): Promise<ComponentInspection> {
  validateInspectOptions(options);
  return host.withSession({ ...options, networkIdleBonusMs: 0 }, async (loaded, cacheNote) => {
    const warnings = [...loaded.warnings];
    const locator = buildTargetLocator(loaded.page, options);

    if (options.autoScroll) await autoScrollPage(loaded.page, options.maxScrolls);
    const waitAttached = () => locator.first().waitFor({ state: "attached", timeout: Math.min(5_000, options.timeoutMs) });
    let matches = await locator.count();
    if (matches === 0) {
      await waitAttached().catch(() => undefined);
      matches = await locator.count();
    }
    if (matches === 0 && !options.autoScroll) {
      await autoScrollPage(loaded.page, options.maxScrolls).catch(() => undefined);
      await waitAttached().catch(() => undefined);
      matches = await locator.count();
    }
    if (matches === 0) warnings.push(`No element matched ${targetLabel(options)}.`);
    if (options.includePlatformFonts) await waitForFonts(loaded.page, Math.min(1_000, options.timeoutMs));

    const allHandles = await locator.elementHandles();
    const handles = allHandles.slice(0, options.maxMatches) as Array<ElementHandle<HTMLElement>>;
    try {
      const elements = await Promise.all(
        handles.map((handle) => handle.evaluate(inspectElementInPage, { styleProperties: INSPECT_STYLE_PROPS })),
      );
      const enrichment = await enrichInspectedElements(loaded.page, handles, {
        includeMatchedRules: options.includeMatchedRules,
        includeBoxModel: options.includeBoxModel,
        includePlatformFonts: options.includePlatformFonts,
        includeStates: options.includeStates,
      }, warnings);
      const mode = targetingMode(options)!;
      const enriched = elements.map((element, index) => ({
        ...element,
        ...enrichment[index],
        targeting: { mode, ...(options.frameSelector ? { frame: options.frameSelector } : {}) },
      }));

      if (cacheNote) warnings.push(cacheNote);
      return {
        metadata: {
          requestedUrl: loaded.requestedUrl,
          finalUrl: loaded.finalUrl,
          title: await loaded.page.title(),
          analyzedAt: new Date().toISOString(),
        },
        selector: targetLabel(options),
        matches,
        elements: enriched,
        warnings,
      };
    } finally {
      await Promise.all(allHandles.map((handle) => handle.dispose().catch(() => undefined)));
    }
  });
}
