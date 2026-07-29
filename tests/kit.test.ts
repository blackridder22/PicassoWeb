import { describe, expect, it } from "vitest";
import { buildReplicateMd, summarizeKit, type KitData } from "../src/kit.js";

const kitData: KitData = {
  url: "https://example.com/",
  title: "Example",
  viewport: { width: 1440, height: 900 },
  design: {
    metadata: {
      requestedUrl: "https://example.com/",
      finalUrl: "https://example.com/",
      title: "Example",
      description: "",
      language: "en",
      viewport: { width: 1440, height: 900 },
      analyzedElements: 10,
      totalElements: 10,
      truncated: false,
      analyzedAt: "2026-07-28T00:00:00.000Z",
    },
    colors: [
      { color: "#112233", count: 5, usages: {}, examples: [], variables: [] },
      { color: "#FFFFFF", count: 3, usages: {}, examples: [], variables: [] },
    ],
    typography: {
      fonts: [{ family: '"Inter", sans-serif', count: 5, weights: ["400"], styles: ["normal"], examples: [] }],
      textStyles: [],
    },
    components: [{ type: "button", count: 2, variants: 1, examples: [] }],
    tokens: [],
    primitives: { borderRadii: [], shadows: [], spacing: [] },
    warnings: [],
  },
  layoutDesktop: {
    tag: "body",
    bounds: { x: 0, y: 0, width: 1440, height: 2000 },
    styles: {},
    children: [
      { tag: "header", section: "header", bounds: { x: 0, y: 0, width: 1440, height: 80 }, styles: {} },
      { tag: "section", section: "hero", id: "hero", bounds: { x: 0, y: 80, width: 1440, height: 600 }, styles: {} },
    ],
  },
  layoutMobile: null,
  animations: {
    keyframes: [{ name: "fade-in", frames: [] }],
    animatedElements: [{ selector: ".hero", animations: [], transitions: [] }],
    scrollReveals: [],
    libraries: [{ name: "GSAP", evidence: "window.gsap", selectors: [] }],
  },
  manifest: [
    { file: "logo-abc12345.svg", type: "image", originalUrl: "https://example.com/logo.svg", usedBy: ["header img"] },
  ],
  inlineSvgCount: 2,
  skippedAssets: 0,
  files: ["REPLICATE.md", "design.json"],
};

describe("replication kit summary", () => {
  it("summarizes colors, fonts, sections, motion, and assets", () => {
    const summary = summarizeKit(kitData);
    expect(summary.topColors).toEqual(["#112233", "#FFFFFF"]);
    expect(summary.fonts).toEqual(["Inter"]);
    expect(summary.layoutSections).toEqual(["header", "hero"]);
    expect(summary.keyframes).toBe(1);
    expect(summary.libraries).toEqual(["GSAP"]);
    expect(summary.assetsDownloaded).toBe(1);
  });
});

describe("REPLICATE.md generation", () => {
  it("renders the guide with sections, motion, and asset references", () => {
    const markdown = buildReplicateMd(kitData);
    expect(markdown).toContain("# Replication kit: Example");
    expect(markdown).toContain("- hero: `#hero` (1440x600 at y=80)");
    expect(markdown).toContain("fade-in");
    expect(markdown).toContain("GSAP");
    expect(markdown).toContain("`assets/logo-abc12345.svg` (image) — used by header img");
    expect(markdown).toContain("compare_replica");
  });
});
