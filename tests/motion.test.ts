import { describe, expect, it } from "vitest";
import {
  buildSamplePlan,
  mergeAnimationInventories,
  normalizeTiming,
  summarizeTrackedMotion,
  type RawMotionTick,
} from "../src/motion.js";
import type { WaapiAnimationRecord } from "../src/types.js";

function record(overrides: Partial<WaapiAnimationRecord> = {}): WaapiAnimationRecord {
  return {
    selector: ".hero",
    type: "css-animation",
    name: "fade-in",
    playState: "running",
    timeline: "document",
    keyframes: [{ offset: 0, opacity: "0" }, { offset: 1, opacity: "1" }],
    timing: { delay: 0, endDelay: 0, duration: 600, easing: "ease", iterations: 1, direction: "normal", fill: "both" },
    startTime: 0,
    currentTime: 120,
    ...overrides,
  };
}

describe("buildSamplePlan", () => {
  it("produces evenly spaced offsets starting at zero", () => {
    expect(buildSamplePlan(4, 250)).toEqual([
      { index: 0, atMs: 0 },
      { index: 1, atMs: 250 },
      { index: 2, atMs: 500 },
      { index: 3, atMs: 750 },
    ]);
  });
});

describe("normalizeTiming", () => {
  it("passes finite numeric timings through", () => {
    const timing = normalizeTiming({ delay: 100, endDelay: 0, duration: 300, easing: "ease-out", iterations: 2, direction: "alternate", fill: "forwards" });
    expect(timing).toEqual({ delay: 100, endDelay: 0, duration: 300, easing: "ease-out", iterations: 2, direction: "alternate", fill: "forwards" });
  });

  it("converts Infinity iterations and auto duration into JSON-safe strings", () => {
    const timing = normalizeTiming({ duration: Number.POSITIVE_INFINITY, iterations: Number.POSITIVE_INFINITY });
    expect(timing.duration).toBe("Infinity");
    expect(timing.iterations).toBe("infinite");
    expect(normalizeTiming({ duration: "auto" }).duration).toBe("auto");
    expect(normalizeTiming({}).duration).toBe("auto");
  });

  it("survives a round-trip through JSON.stringify without nulls", () => {
    const timing = normalizeTiming({ iterations: Number.POSITIVE_INFINITY, duration: 500 });
    expect(JSON.parse(JSON.stringify(timing))).toEqual(timing);
  });
});

describe("mergeAnimationInventories", () => {
  it("keeps animations that only appear in one pass", () => {
    const early = [record({ selector: ".a", type: "css-transition", name: "opacity" })];
    const late = [record({ selector: ".b", type: "waapi", name: "" })];
    const merged = mergeAnimationInventories(early, late, 10);
    expect(merged.map((entry) => entry.selector)).toEqual([".a", ".b"]);
  });

  it("dedupes the same animation seen twice and prefers the record with keyframes", () => {
    const withoutFrames = record({ keyframes: [] });
    const withFrames = record();
    const merged = mergeAnimationInventories([withoutFrames], [withFrames], 10);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.keyframes).toHaveLength(2);
  });

  it("caps the merged inventory", () => {
    const many = Array.from({ length: 5 }, (_, index) => record({ selector: `.item-${index}` }));
    expect(mergeAnimationInventories(many, [], 3)).toHaveLength(3);
  });
});

describe("summarizeTrackedMotion", () => {
  const tick = (atMs: number, opacity: string, transform = "none"): RawMotionTick => ({
    atMs,
    scrollY: 0,
    samples: [
      { selector: ".mover", styles: { opacity, transform } },
      { selector: ".static", styles: { opacity: "1", transform: "none" } },
    ],
  });

  it("drops elements whose properties never changed", () => {
    const result = summarizeTrackedMotion([tick(0, "0"), tick(250, "0.5"), tick(500, "1")]);
    expect(result.map((entry) => entry.selector)).toEqual([".mover"]);
  });

  it("reports which properties changed and keeps the moving ticks", () => {
    const result = summarizeTrackedMotion([tick(0, "0"), tick(250, "0.5"), tick(500, "1"), tick(750, "1")]);
    const mover = result[0]!;
    expect(mover.changedProperties).toEqual(["opacity"]);
    expect(mover.samples.map((sample) => sample.styles.opacity)).toEqual(["0", "0.5", "1", "1"]);
  });

  it("collapses long stretches where nothing moves, keeping first and last", () => {
    const result = summarizeTrackedMotion([tick(0, "0"), tick(250, "1"), tick(500, "1"), tick(750, "1"), tick(1000, "1")]);
    const mover = result[0]!;
    expect(mover.samples.map((sample) => sample.atMs)).toEqual([0, 250, 1000]);
  });

  it("ignores elements that vanished (null styles) and single-sample elements", () => {
    const ticks: RawMotionTick[] = [
      { atMs: 0, scrollY: 0, samples: [{ selector: ".gone", styles: { opacity: "1" } }] },
      { atMs: 250, scrollY: 0, samples: [{ selector: ".gone", styles: null }] },
    ];
    expect(summarizeTrackedMotion(ticks)).toEqual([]);
  });
});
