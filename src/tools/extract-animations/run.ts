import { waitForFonts } from "../../analyzer.js";
import type { WaitUntil } from "../../browser.js";
import { extractKeyframes } from "../../css.js";
import { mergeAnimationInventories } from "../../motion.js";
import { enumerateAnimationsInPage } from "../../page-extractors.js";
import type { ToolHost } from "../shared/host.js";
import { captureStateTransitions, type InteractionState } from "./cdp-states.js";
import { extractAnimationsInPage } from "./extractor.js";
import { generateMotionCss } from "./generate-css.js";
import { joinKeyframesToElements, normalizeElementMotion } from "./normalize.js";
import type { AnimationExtraction } from "./types.js";

export interface AnimationOptions {
  url: string;
  maxElements: number;
  includeScrollEffects: boolean;
  interactionStates: InteractionState[];
  maxWaapiAnimations: number;
  includeGeneratedCss: boolean;
  timeoutMs: number;
  waitUntil: WaitUntil;
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
  allowPrivateNetwork: boolean;
  autoScroll: boolean;
  maxScrolls: number;
}

export async function runExtractAnimations(host: ToolHost, options: AnimationOptions): Promise<AnimationExtraction> {
  return host.withSession(options, async (loaded, cacheNote) => {
    await waitForFonts(loaded.page);
    const inventoryBeforeScroll = await loaded.page.evaluate(enumerateAnimationsInPage, {
      maxAnimations: options.maxWaapiAnimations,
    });
    const snapshot = await loaded.page.evaluate(extractAnimationsInPage, {
      maxElements: options.maxElements,
      includeScrollEffects: options.includeScrollEffects,
      maxScrolls: options.maxScrolls,
    });
    const inventoryAfterScroll = await loaded.page.evaluate(enumerateAnimationsInPage, {
      maxAnimations: options.maxWaapiAnimations,
    });
    const known = new Set(snapshot.keyframes.map((frame) => frame.name));
    const fallback = extractKeyframes(loaded.cssTexts).filter((frame) => !known.has(frame.name));
    const animatedElements = snapshot.animatedElements.map(normalizeElementMotion);
    const keyframes = joinKeyframesToElements([...snapshot.keyframes, ...fallback], animatedElements);
    const warnings = [...loaded.warnings, ...snapshot.warnings, ...(cacheNote ? [cacheNote] : [])];
    if (inventoryBeforeScroll.total > options.maxWaapiAnimations || inventoryAfterScroll.total > options.maxWaapiAnimations) {
      warnings.push(`The Web Animations inventory was capped at ${options.maxWaapiAnimations} records.`);
    }
    const unreadable = inventoryBeforeScroll.unreadableKeyframes + inventoryAfterScroll.unreadableKeyframes;
    if (unreadable) warnings.push(`${unreadable} live animation keyframe set(s) could not be read.`);
    const stateTransitions = await captureStateTransitions(loaded.page, animatedElements, options.interactionStates, warnings);
    const generated = options.includeGeneratedCss ? generateMotionCss(keyframes, animatedElements) : null;
    if (generated?.truncated) warnings.push("generatedCss exceeded 50KB and was truncated.");
    return {
      metadata: {
        requestedUrl: loaded.requestedUrl,
        finalUrl: loaded.finalUrl,
        title: await loaded.page.title(),
        analyzedAt: new Date().toISOString(),
      },
      keyframes,
      animatedElements,
      scrollReveals: snapshot.scrollReveals,
      libraries: snapshot.libraries,
      waapiAnimations: mergeAnimationInventories(
        inventoryBeforeScroll.animations,
        inventoryAfterScroll.animations,
        options.maxWaapiAnimations,
      ),
      stateTransitions,
      ...(generated ? { generatedCss: generated.css } : {}),
      warnings,
    };
  });
}
