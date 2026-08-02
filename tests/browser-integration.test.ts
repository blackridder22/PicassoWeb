import { createServer as createHttpServer, type Server } from "node:http";
import { afterAll, describe, expect, it } from "vitest";
import { DesignAnalyzer } from "../src/analyzer.js";

const browserAvailable = Boolean(process.env.CHROME_EXECUTABLE_PATH);
const analyzer = new DesignAnalyzer();

afterAll(async () => {
  await analyzer.close();
});

/** Serve a map of path -> HTML on an ephemeral localhost port. */
async function serveFixture(pages: Record<string, string>): Promise<{ baseUrl: string; server: Server }> {
  const server = createHttpServer((request, response) => {
    const pathName = new URL(request.url ?? "/", "http://localhost").pathname;
    const body = pages[pathName];
    if (body === undefined) {
      response.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Fixture server did not bind a port.");
  return { baseUrl: `http://127.0.0.1:${address.port}`, server };
}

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

describe.skipIf(!browserAvailable)("capture_motion integration", () => {
  it(
    "captures CSS, WAAPI, and rAF-driven motion from a live page",
    async () => {
      const { baseUrl, server } = await serveFixture({
        "/": `
          <!doctype html>
          <html lang="en">
            <head>
              <title>Motion Fixture</title>
              <style>
                @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
                .spinner { width: 40px; height: 40px; background: #36f; animation: spin 3s linear infinite; }
                .fader { width: 40px; height: 40px; background: #2a6; }
                .raf-box { width: 40px; height: 40px; background: #c34; }
              </style>
            </head>
            <body>
              <div class="spinner"></div>
              <div class="fader"></div>
              <div class="raf-box"></div>
              <script>
                document.querySelector(".fader").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 2000, fill: "forwards" });
                const box = document.querySelector(".raf-box");
                const start = performance.now();
                function step(now) {
                  box.style.transform = "translateX(" + Math.round(now - start) / 10 + "px)";
                  requestAnimationFrame(step);
                }
                requestAnimationFrame(step);
              </script>
            </body>
          </html>
        `,
      });
      try {
        const result = await analyzer.captureMotion({
          url: `${baseUrl}/`,
          trigger: "load",
          samples: 5,
          intervalMs: 150,
          trackSelectors: [".raf-box"],
          maxTrackedElements: 12,
          maxAnimations: 60,
          maxInlineFrames: 0,
          timeoutMs: 15_000,
          waitUntil: "domcontentloaded",
          viewport: { width: 800, height: 600 },
          allowPrivateNetwork: true,
        });

        expect(result.frames).toHaveLength(5);
        expect(result.frames.every((frame) => frame.capturedAtMs >= frame.atMs)).toBe(true);

        const cssAnimation = result.animations.find((entry) => entry.type === "css-animation");
        expect(cssAnimation?.name).toBe("spin");
        expect(cssAnimation?.timing.iterations).toBe("infinite");
        expect(cssAnimation?.keyframes.length).toBeGreaterThanOrEqual(2);

        const waapi = result.animations.find((entry) => entry.type === "waapi");
        expect(waapi?.timing.duration).toBe(2_000);
        expect(waapi?.keyframes).toHaveLength(2);

        // The rAF loop never appears in getAnimations(); the numeric samples catch it.
        const rafMotion = result.trackedElements.find((entry) => entry.selector.includes("raf-box"));
        expect(rafMotion?.changedProperties).toContain("transform");
        expect(rafMotion && rafMotion.samples.length >= 2).toBe(true);

        // The whole result must survive JSON serialization (Infinity would become null).
        expect(JSON.parse(JSON.stringify(result)).animations).toEqual(result.animations);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    60_000,
  );
});

describe.skipIf(!browserAvailable)("crawl_site integration", () => {
  it(
    "crawls linked pages breadth-first and merges a site-wide design system",
    async () => {
      const page = (title: string, extra: string, links: string) => `
        <!doctype html>
        <html lang="en">
          <head>
            <title>${title}</title>
            <style>body { color: #112233; font-family: Arial, sans-serif; } .accent { color: #445566; }</style>
          </head>
          <body>
            <h1>${title}</h1>
            <p>Shared body copy for every page.</p>
            ${extra}
            <nav>${links}</nav>
          </body>
        </html>
      `;
      const { baseUrl, server } = await serveFixture({
        "/": page(
          "Home",
          "",
          '<a href="/pricing">Pricing</a> <a href="/about">About</a> <a href="/admin/secret">Admin</a> <a href="/logo.svg">Logo</a> <a href="https://other.example/">Elsewhere</a>',
        ),
        "/pricing": page("Pricing", '<p class="accent">Only pricing uses this accent color.</p>', '<a href="/">Home</a>'),
        "/about": page("About", "", '<a href="/">Home</a> <a href="/pricing">Pricing</a>'),
      });
      try {
        const result = await analyzer.crawlSite({
          url: `${baseUrl}/`,
          maxPages: 5,
          maxDepth: 2,
          includePatterns: [],
          excludePatterns: ["/admin*"],
          stripQuery: true,
          maxLinksPerPage: 50,
          maxElementsPerPage: 500,
          includeScreenshots: false,
          timeoutMs: 15_000,
          waitUntil: "domcontentloaded",
          viewport: { width: 800, height: 600 },
          allowPrivateNetwork: true,
          autoScroll: false,
          maxScrolls: 5,
        });

        expect(result.pagesCrawled).toBe(3);
        const depthByTitle = new Map(result.pages.map((entry) => [entry.title, entry.depth]));
        expect(depthByTitle.get("Home")).toBe(0);
        expect(depthByTitle.get("Pricing")).toBe(1);
        expect(depthByTitle.get("About")).toBe(1);

        expect(result.designSystem.sharedColors).toEqual(
          expect.arrayContaining([expect.objectContaining({ color: "#112233", pages: 3 })]),
        );
        const pricingUnique = result.designSystem.perPageUnique.find((entry) => entry.url.includes("/pricing"));
        expect(pricingUnique?.colors).toContain("#445566");

        expect(result.skipped).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ reason: "did not match include/exclude path patterns" }),
            expect.objectContaining({ reason: "non-HTML file extension" }),
          ]),
        );
        expect(result.pages.every((entry) => entry.url.startsWith(baseUrl))).toBe(true);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    60_000,
  );
});
