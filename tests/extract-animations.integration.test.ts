import { afterAll, describe, expect, it } from "vitest";
import { DesignAnalyzer, type AnimationOptions } from "../src/analyzer.js";
import { serveFixture } from "./helpers/fixture-server.js";

const browserAvailable = Boolean(process.env.CHROME_EXECUTABLE_PATH);
const analyzer = new DesignAnalyzer();
afterAll(async () => analyzer.close());

describe.skipIf(!browserAvailable)("extract_animations V2 integration", () => {
  it("joins CSS motion, inventories WAAPI, reveals hover targets, and emits runnable CSS", async () => {
    const { baseUrl, server } = await serveFixture({
      "/": `<!doctype html><html><head><style>
        @keyframes spin { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }
        .spinner { width:40px; height:40px; animation: spin 2s linear infinite; }
        .btn { width:160px; height:60px; background-color: rgb(10, 20, 30); transition: background-color .2s ease; }
        .btn:hover { background-color: rgb(200, 100, 50); }
        .fader { width:30px; height:30px; }
      </style></head><body><div class="spinner"></div><button class="btn">Hover</button><div class="fader"></div>
      <script>document.querySelector('.fader').animate([{opacity:0},{opacity:1}], {duration:2000, fill:'forwards'});</script>
      </body></html>`,
    });
    const options: AnimationOptions = {
      url: `${baseUrl}/`,
      maxElements: 1_000,
      includeScrollEffects: false,
      interactionStates: ["hover"],
      maxWaapiAnimations: 60,
      includeGeneratedCss: true,
      timeoutMs: 15_000,
      waitUntil: "domcontentloaded",
      viewport: { width: 800, height: 600 },
      allowPrivateNetwork: true,
      autoScroll: false,
      maxScrolls: 5,
    };
    try {
      const result = await analyzer.extractAnimations(options);
      expect(Object.keys(result)).toEqual(expect.arrayContaining([
        "metadata", "keyframes", "animatedElements", "scrollReveals", "libraries", "warnings",
      ]));
      const spin = result.keyframes.find((keyframe) => keyframe.name === "spin");
      expect(spin?.usedBy).toEqual(expect.arrayContaining([expect.stringContaining("spinner")]));
      expect(result.waapiAnimations).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: "css-animation", name: "spin" }),
        expect.objectContaining({ type: "waapi", timing: expect.objectContaining({ duration: 2_000 }) }),
      ]));
      const cssAnimation = result.animatedElements.flatMap((element) => element.animations).find((animation) => animation.name === "spin");
      expect(cssAnimation).toEqual(expect.objectContaining({ durationMs: 2_000, delayMs: 0, iterations: "infinite" }));
      expect(result.stateTransitions).toEqual(expect.arrayContaining([
        expect.objectContaining({
          selector: expect.stringContaining("btn"),
          state: "hover",
          changed: expect.objectContaining({ "background-color": { from: "rgb(10, 20, 30)", to: "rgb(200, 100, 50)" } }),
        }),
      ]));

      const { context, page } = await analyzer.newPage({ viewport: { width: 400, height: 300 } });
      try {
        await page.setContent('<div class="spinner"></div>');
        await page.addStyleTag({ content: result.generatedCss });
        expect(await page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
      } finally {
        await context.close();
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);
});
