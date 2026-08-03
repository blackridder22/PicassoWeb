import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DesignAnalyzer } from "../src/analyzer.js";
import { serveFixture } from "./helpers/fixture-server.js";

const browserAvailable = Boolean(process.env.CHROME_EXECUTABLE_PATH);
const analyzer = new DesignAnalyzer();

afterAll(async () => analyzer.close());

describe.skipIf(!browserAvailable)("moved extractor compatibility paths", () => {
  it("keeps extract_responsive and create_replication_kit on the V2 layout/animation barrels", async () => {
    const { baseUrl, server } = await serveFixture({
      "/": `<!doctype html><html><head><style>
        @keyframes pulse { from { opacity: .5 } to { opacity: 1 } }
        .hero { display:grid;grid-template-columns:1fr 1fr;animation:pulse 2s linear infinite }
        @media (max-width: 500px) { .hero { grid-template-columns:1fr } }
      </style></head><body><main><section class="hero"><h1>Fixture</h1><p>Responsive copy</p></section></main></body></html>`,
    });
    const outputDir = await mkdtemp(path.join(tmpdir(), "picassoweb-v010-"));
    const navigation = {
      url: `${baseUrl}/`, timeoutMs: 15_000, waitUntil: "domcontentloaded" as const,
      viewport: { width: 800, height: 600 }, allowPrivateNetwork: true, autoScroll: false, maxScrolls: 5,
    };
    try {
      const responsive = await analyzer.extractResponsive({
        ...navigation, widths: [400, 800], maxDepth: 4, maxNodes: 80, maxHeightPx: 1_000,
      });
      expect(responsive.viewports).toHaveLength(2);
      expect(responsive.viewports.every((viewport) => viewport.layout !== null)).toBe(true);

      await analyzer.createReplicationKit({
        ...navigation,
        outputDir,
        includeMobile: true,
        mobileViewportWidth: 400,
        mobileViewportHeight: 600,
        maxElements: 500,
        maxAssets: 20,
        maxBytesPerAsset: 1_000_000,
        maxSvgBytes: 100_000,
        maxHeightPx: 1_000,
      });
      const layout = JSON.parse(await readFile(path.join(outputDir, "layout.json"), "utf8")) as { desktop: unknown; mobile: unknown };
      const animations = JSON.parse(await readFile(path.join(outputDir, "animations.json"), "utf8")) as {
        keyframes: Array<{ name: string; usedBy?: string[] }>;
      };
      expect(layout.desktop).toBeTruthy();
      expect(layout.mobile).toBeTruthy();
      expect(animations.keyframes.find((keyframe) => keyframe.name === "pulse")?.usedBy).toEqual([
        expect.stringContaining("hero"),
      ]);
    } finally {
      await Promise.all([
        new Promise<void>((resolve) => server.close(() => resolve())),
        rm(outputDir, { recursive: true, force: true }),
      ]);
    }
  }, 60_000);
});
