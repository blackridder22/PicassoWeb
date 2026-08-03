import { describe, expect, it } from "vitest";
import { generateMotionCss } from "../src/tools/extract-animations/generate-css.js";
import { joinKeyframesToElements, parseCssTime, parseCssTimeList, parseIterations } from "../src/tools/extract-animations/normalize.js";
import type { ElementMotion, KeyframeAnimation } from "../src/tools/extract-animations/types.js";

const keyframes: KeyframeAnimation[] = [
  { name: "spin", frames: [{ offset: "from", styles: { transform: "rotate(0deg)" } }, { offset: "to", styles: { transform: "rotate(360deg)" } }] },
  { name: "fade", frames: [{ offset: "0%", styles: { opacity: "0" } }, { offset: "100%", styles: { opacity: "1" } }] },
];
const elements: ElementMotion[] = [{
  selector: ".spinner",
  animations: [
    { name: "spin", duration: "0.3s", timingFunction: "linear", delay: "100ms", iterationCount: "infinite", direction: "normal", fillMode: "both" },
    { name: "fade", duration: "300ms", timingFunction: "ease", delay: "0s", iterationCount: "2", direction: "normal", fillMode: "forwards" },
  ],
  transitions: [{ property: "opacity", duration: "0.2s", timingFunction: "ease", delay: "0s" }],
}];

describe("extract_animations normalization", () => {
  it("parses CSS timing and iteration syntax", () => {
    expect(parseCssTime("0.3s")).toBe(300);
    expect(parseCssTime("300ms")).toBe(300);
    expect(parseCssTimeList("0.3s, 150ms")).toEqual([300, 150]);
    expect(parseIterations("infinite")).toBe("infinite");
    expect(parseIterations("2.5")).toBe(2.5);
  });

  it("joins every keyframe name to all referencing selectors", () => {
    expect(joinKeyframesToElements(keyframes, elements)).toEqual([
      expect.objectContaining({ name: "spin", usedBy: [".spinner"] }),
      expect.objectContaining({ name: "fade", usedBy: [".spinner"] }),
    ]);
  });

  it("generates stable, paste-ready CSS", () => {
    const result = generateMotionCss(keyframes, elements);
    expect(result.truncated).toBe(false);
    expect(result.css).toBe(`@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@keyframes fade {
  0% {
    opacity: 0;
  }
  100% {
    opacity: 1;
  }
}

.spinner {
  animation: spin 0.3s linear 100ms infinite normal both, fade 300ms ease 0s 2 normal forwards;
}

.spinner {
  transition: opacity 0.2s ease 0s;
}
`);
  });
});
