import { describe, expect, it } from "vitest";
import { extractMediaConditionsFromCss, mergeMediaQueries, parseBreakpoints } from "../src/responsive.js";

describe("media condition extraction from raw CSS", () => {
  it("collects and normalizes @media conditions", () => {
    const conditions = extractMediaConditionsFromCss([
      "/* c */ @media (min-width: 768px) { .a { color: red } } @media screen and (max-width:  991.98px) { .b { color: blue } }",
      "@media (min-width: 768px) { .c { color: green } }",
    ]);
    expect(conditions).toEqual(["(min-width: 768px)", "screen and (max-width: 991.98px)"]);
  });
});

describe("breakpoint parsing", () => {
  it("reads px, em, and rem widths and rounds fractional boundaries", () => {
    const breakpoints = parseBreakpoints([
      "(min-width: 576px)",
      "(max-width: 991.98px)",
      "screen and (min-width: 48em)",
      "(min-width: 90rem) and (orientation: landscape)",
      "(prefers-reduced-motion: reduce)",
    ]);
    expect(breakpoints).toEqual([576, 768, 992, 1440]);
  });
});

describe("media query merging", () => {
  it("dedupes by condition and keeps fallback-only conditions with zero counts", () => {
    const merged = mergeMediaQueries(
      [
        { condition: "(min-width: 768px)", ruleCount: 10, sampleSelectors: [".nav"] },
        { condition: "(min-width:  768px)", ruleCount: 5, sampleSelectors: [".hero"] },
      ],
      ["(min-width: 768px)", "print"],
    );
    expect(merged).toEqual([
      { condition: "(min-width: 768px)", ruleCount: 15, sampleSelectors: [".nav", ".hero"] },
      { condition: "print", ruleCount: 0, sampleSelectors: [] },
    ]);
  });
});
