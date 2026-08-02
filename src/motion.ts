import type { TrackedElementMotion, WaapiAnimationRecord } from "./types.js";

export interface SampleTick {
  index: number;
  atMs: number;
}

/** One raw sampling tick as collected in the page, before element-major pivoting. */
export interface RawMotionTick {
  atMs: number;
  scrollY: number;
  samples: Array<{ selector: string; styles: Record<string, string> | null }>;
}

/** Planned capture offsets: 0, interval, 2*interval, … The caller drift-corrects to these. */
export function buildSamplePlan(samples: number, intervalMs: number): SampleTick[] {
  return Array.from({ length: samples }, (_, index) => ({ index, atMs: index * intervalMs }));
}

/**
 * Re-normalize an effect timing object defensively on the Node side. Infinity and the
 * literal "auto" survive page.evaluate transport but not JSON.stringify (they become
 * null), so they must be strings before the result is serialized for the client.
 */
export function normalizeTiming(timing: Record<string, unknown>): WaapiAnimationRecord["timing"] {
  const finite = (value: unknown, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const text = (value: unknown, fallback: string): string => (typeof value === "string" && value ? value : fallback);

  const duration = timing.duration;
  const iterations = timing.iterations;
  return {
    delay: finite(timing.delay, 0),
    endDelay: finite(timing.endDelay, 0),
    duration:
      typeof duration === "number" && Number.isFinite(duration) ? duration : duration == null ? "auto" : String(duration),
    easing: text(timing.easing, "linear"),
    iterations:
      typeof iterations === "number"
        ? Number.isFinite(iterations)
          ? iterations
          : "infinite"
        : iterations === "infinite"
          ? "infinite"
          : 1,
    direction: text(timing.direction, "normal"),
    fill: text(timing.fill, "auto"),
  };
}

/**
 * Merge two Web Animations inventories taken at different moments. Finished transitions
 * disappear from getAnimations() and late tweens appear after the first pass, so neither
 * enumeration alone is complete. Records dedupe by identity (selector + type + name +
 * duration); when both passes saw the same animation, the one that could read its
 * keyframes wins.
 */
export function mergeAnimationInventories(
  first: WaapiAnimationRecord[],
  second: WaapiAnimationRecord[],
  cap: number,
): WaapiAnimationRecord[] {
  const merged: WaapiAnimationRecord[] = [];
  const indexByKey = new Map<string, number>();
  const keyOf = (record: WaapiAnimationRecord): string =>
    [record.selector, record.type, record.name ?? "", String(record.timing.duration), record.pseudoElement ?? ""].join("|");

  for (const record of [...first, ...second]) {
    const key = keyOf(record);
    const existing = indexByKey.get(key);
    if (existing === undefined) {
      indexByKey.set(key, merged.length);
      merged.push(record);
    } else if (!merged[existing]!.keyframes.length && record.keyframes.length) {
      merged[existing] = record;
    }
  }
  return merged.slice(0, cap);
}

/**
 * Pivot tick-major raw samples into per-element motion curves. Elements whose sampled
 * properties never changed across the window are dropped; for the rest, only the ticks
 * where a changed property actually moved (plus the first and last) are kept.
 */
export function summarizeTrackedMotion(ticks: RawMotionTick[]): TrackedElementMotion[] {
  const byElement = new Map<string, Array<{ atMs: number; styles: Record<string, string> }>>();
  for (const tick of ticks) {
    for (const sample of tick.samples) {
      if (!sample.styles) continue;
      let list = byElement.get(sample.selector);
      if (!list) {
        list = [];
        byElement.set(sample.selector, list);
      }
      list.push({ atMs: tick.atMs, styles: sample.styles });
    }
  }

  const results: TrackedElementMotion[] = [];
  for (const [selector, samples] of byElement) {
    if (samples.length < 2) continue;
    const first = samples[0]!;
    const changed = new Set<string>();
    for (const sample of samples) {
      for (const [property, value] of Object.entries(sample.styles)) {
        if (first.styles[property] !== value) changed.add(property);
      }
    }
    if (!changed.size) continue;

    const changedProperties = [...changed].sort();
    const kept = [first];
    for (let index = 1; index < samples.length; index += 1) {
      const previous = kept[kept.length - 1]!;
      const current = samples[index]!;
      const moved = changedProperties.some((property) => current.styles[property] !== previous.styles[property]);
      if (moved || index === samples.length - 1) kept.push(current);
    }
    results.push({ selector, changedProperties, samples: kept });
  }
  return results;
}
