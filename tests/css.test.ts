import { describe, expect, it } from "vitest";
import { classifyCssVariable, extractCssVariables, mergeCssVariables } from "../src/css.js";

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
