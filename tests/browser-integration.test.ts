import { afterAll, describe, expect, it } from "vitest";
import { DesignAnalyzer } from "../src/analyzer.js";

const browserAvailable = Boolean(process.env.CHROME_EXECUTABLE_PATH);
const analyzer = new DesignAnalyzer();

afterAll(async () => {
  await analyzer.close();
});

describe.skipIf(!browserAvailable)("browser extraction", () => {
  it("extracts computed design data from rendered HTML", async () => {
    const result = await analyzer.analyzeHtml({
      html: `
        <!doctype html>
        <html lang="en">
          <head><title>Fixture</title><meta name="description" content="Test design"></head>
          <body>
            <main>
              <article class="card">
                <h1>Design inspection</h1>
                <p>A rendered component.</p>
                <button class="button-primary">Continue</button>
              </article>
            </main>
          </body>
        </html>
      `,
      css: `
        :root { --color-brand: #6d5dfc; --radius-card: 16px; }
        body { margin: 0; font-family: Inter, sans-serif; color: #18181b; }
        .card { margin: 24px; padding: 24px; border-radius: var(--radius-card); box-shadow: 0 8px 30px rgb(0 0 0 / .12); }
        .button-primary { color: white; background: var(--color-brand); padding: 12px 16px; border: 0; border-radius: 8px; }
      `,
      timeoutMs: 10_000,
      viewport: { width: 1_280, height: 800 },
      maxElements: 1_000,
      maxComponentExamples: 3,
      includeHidden: false,
    });

    expect(result.metadata.title).toBe("Fixture");
    expect(result.metadata.description).toBe("Test design");
    expect(result.colors.some((color) => color.color === "#6D5DFC")).toBe(true);
    expect(result.typography.fonts.some((font) => font.family.includes("Inter"))).toBe(true);
    expect(result.tokens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "--color-brand", kind: "color" }),
        expect.objectContaining({ name: "--radius-card", kind: "radius" }),
      ]),
    );
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "card", count: 1 }),
        expect.objectContaining({ type: "button", count: 1 }),
      ]),
    );
  });
});
