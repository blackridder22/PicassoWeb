import { describe, expect, it } from "vitest";
import {
  buildRootVariableBlock,
  classifyCssVariable,
  extractCssVariables,
  extractFontFaceUrls,
  extractKeyframes,
  mergeCssVariables,
} from "../src/css.js";

describe("CSS variable extraction", () => {
  it("extracts and classifies design tokens", () => {
    const tokens = extractCssVariables([
      `
        :root {
          --color-brand: #6d5dfc;
          --font-body: Inter, sans-serif;
          --space-4: 1rem;
          --radius-card: 16px;
          --shadow-raised: 0 8px 30px rgb(0 0 0 / .12);
        }
      `,
    ]);

    expect(tokens).toEqual([
      { name: "--color-brand", value: "#6d5dfc", kind: "color" },
      { name: "--font-body", value: "Inter, sans-serif", kind: "typography" },
      { name: "--radius-card", value: "16px", kind: "radius" },
      { name: "--shadow-raised", value: "0 8px 30px rgb(0 0 0 / .12)", kind: "shadow" },
      { name: "--space-4", value: "1rem", kind: "spacing" },
    ]);
  });

  it("keeps the first value when sources repeat a token", () => {
    const merged = mergeCssVariables(
      [{ name: "--brand", value: "red", kind: "color" }],
      [{ name: "--brand", value: "blue", kind: "color" }],
    );
    expect(merged[0]?.value).toBe("red");
  });

  it("falls back to other for an unknown token", () => {
    expect(classifyCssVariable("--duration-fast", "120ms")).toBe("other");
  });
});

describe("@keyframes extraction", () => {
  it("parses named keyframe blocks with their frames", () => {
    const frames = extractKeyframes([
      `
        /* comment { not a frame } */
        @keyframes fade-in {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @-webkit-keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `,
    ]);

    const fade = frames.find((frame) => frame.name === "fade-in");
    expect(fade?.frames).toEqual([
      { offset: "from", styles: { opacity: "0", transform: "translateY(20px)" } },
      { offset: "to", styles: { opacity: "1", transform: "translateY(0)" } },
    ]);
    expect(frames.find((frame) => frame.name === "spin")?.frames).toHaveLength(2);
  });

  it("dedupes keyframes by name", () => {
    const frames = extractKeyframes([
      "@keyframes pulse { 0% { opacity: .5 } }",
      "@keyframes pulse { 0% { opacity: 1 } }",
    ]);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.frames[0]?.styles.opacity).toBe(".5");
  });
});

describe(":root variable block for cloned sections", () => {
  it("declares referenced variables including transitive references", () => {
    const block = buildRootVariableBlock(".btn { color: var(--brand); }", {
      "--brand": "var(--brand-500)",
      "--brand-500": "#6d5dfc",
      "--unused": "red",
    });
    expect(block).toBe(":root {\n  --brand: var(--brand-500);\n  --brand-500: #6d5dfc;\n}");
  });

  it("returns an empty string when the CSS references no known variables", () => {
    expect(buildRootVariableBlock(".btn { color: red; }", { "--brand": "#fff" })).toBe("");
    expect(buildRootVariableBlock(".btn { color: var(--missing); }", {})).toBe("");
  });
});

describe("@font-face URL extraction", () => {
  it("collects and resolves src URLs against a base", () => {
    const urls = extractFontFaceUrls(
      [
        `@font-face {
          font-family: "Inter";
          src: url("/fonts/inter.woff2") format("woff2"), url("./inter.woff") format("woff");
        }`,
      ],
      "https://example.com/assets/style.css",
    );
    expect(urls).toEqual([
      "https://example.com/fonts/inter.woff2",
      "https://example.com/assets/inter.woff",
    ]);
  });

  it("ignores data: URIs", () => {
    const urls = extractFontFaceUrls([
      "@font-face { src: url(data:font/woff2;base64,AAAA) format('woff2'); }",
    ]);
    expect(urls).toEqual([]);
  });
});
