import type { ElementMotion, KeyframeAnimation } from "./types.js";

export function parseCssTime(value: string): number {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return 0;
  const numeric = Number.parseFloat(normalized);
  if (!Number.isFinite(numeric)) return 0;
  return normalized.endsWith("ms") ? numeric : normalized.endsWith("s") ? numeric * 1_000 : numeric;
}

export function parseCssTimeList(value: string): number[] {
  return value.split(",").map(parseCssTime);
}

export function parseIterations(value: string): number | "infinite" {
  if (value.trim().toLowerCase() === "infinite") return "infinite";
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 1;
}

export function normalizeElementMotion(motion: ElementMotion): ElementMotion {
  return {
    ...motion,
    animations: motion.animations.map((animation) => ({
      ...animation,
      durationMs: parseCssTime(animation.duration),
      delayMs: parseCssTime(animation.delay),
      iterations: parseIterations(animation.iterationCount),
    })),
    transitions: motion.transitions.map((transition) => ({
      ...transition,
      durationMs: parseCssTime(transition.duration),
      delayMs: parseCssTime(transition.delay),
    })),
  };
}

export function joinKeyframesToElements(
  keyframes: KeyframeAnimation[],
  elements: ElementMotion[],
): KeyframeAnimation[] {
  const users = new Map<string, Set<string>>();
  for (const element of elements) {
    for (const animation of element.animations) {
      let selectors = users.get(animation.name);
      if (!selectors) {
        selectors = new Set<string>();
        users.set(animation.name, selectors);
      }
      selectors.add(element.selector);
    }
  }
  return keyframes.map((keyframe) => ({ ...keyframe, usedBy: [...(users.get(keyframe.name) ?? [])] }));
}
