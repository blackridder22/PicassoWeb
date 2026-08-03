import { afterAll, describe, expect, it } from "vitest";
import { DesignAnalyzer, type CompareOptions } from "../src/analyzer.js";
import { diffScreenshotsInPage } from "../src/tools/compare-replica/diff.js";
import { serveFixture } from "./helpers/fixture-server.js";

const browserAvailable = Boolean(process.env.CHROME_EXECUTABLE_PATH);
const analyzer = new DesignAnalyzer();
afterAll(async () => analyzer.close());

const common = (originalUrl: string): Omit<CompareOptions, "replicaUrl" | "replicaPath"> => ({
  originalUrl,
  fullPage: true,
  maxHeightPx: 3_000,
  threshold: 30,
  colorMetric: "yiq",
  ignoreAntialiasing: true,
  attributeRegions: true,
  selfCheck: false,
  alignSections: false,
  allowPrivateReplica: true,
  timeoutMs: 15_000,
  waitUntil: "domcontentloaded",
  viewport: { width: 800, height: 600 },
  allowPrivateNetwork: true,
  autoScroll: false,
  maxScrolls: 5,
});

describe.skipIf(!browserAvailable)("compare_replica V2 integration", () => {
  it("self-checks deterministically with WAAPI, rAF, and a delayed image", async () => {
    const { baseUrl, server } = await serveFixture({
      "/": `<!doctype html><html><body><img src="/slow.svg" width="60" height="60"><div class="spinner"></div><div class="ticker"></div>
        <style>.spinner,.ticker{width:50px;height:50px;background:#369;margin:8px}</style>
        <script>
          document.querySelector('.spinner').animate([{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}],{duration:1000,iterations:Infinity});
          const ticker=document.querySelector('.ticker'); const start=performance.now();
          function tick(now){ticker.style.transform='translateX('+Math.round((now-start)%20)+'px)';requestAnimationFrame(tick)} requestAnimationFrame(tick);
        </script></body></html>`,
      "/slow.svg": { body: '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="#c63"/></svg>', delayMs: 400 },
    });
    try {
      const result = await analyzer.compareReplica({ ...common(`${baseUrl}/`), selfCheck: true });
      expect(result.matchPercent).toBeGreaterThanOrEqual(99.5);
      expect(result.determinismCheck).toEqual({ expected: 99.5, passed: true });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);

  it("detects and attributes a component color difference", async () => {
    const page = (background: string, headingShift: number) => `<!doctype html><html><head><style>
      *{box-sizing:border-box}body{margin:0}.cta{width:400px;height:200px;background:${background};color:white;padding:30px}
      h1{margin:0;transform:translateX(${headingShift}px)}
    </style></head><body><section class="cta"><h1>Join now</h1><p>Call to action</p></section></body></html>`;
    const { baseUrl, server } = await serveFixture({ "/original": page("rgb(20, 80, 180)", 0), "/replica": page("rgb(200, 60, 40)", 20) });
    try {
      const result = await analyzer.compareReplica({ ...common(`${baseUrl}/original`), replicaUrl: `${baseUrl}/replica`, fullPage: false });
      expect(result.matchPercent).toBeLessThan(100);
      expect(result.worstRegions).toEqual(expect.arrayContaining([
        expect.objectContaining({
          attribution: expect.objectContaining({
            originalSelector: expect.stringContaining(".cta"),
            replicaSelector: expect.stringContaining(".cta"),
            sameSelector: true,
            styleDeltas: expect.objectContaining({ "background-color": expect.any(Object) }),
          }),
        }),
      ]));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);

  it("excludes anti-aliased edges and exactly preserves legacy rgbSum counts when requested", async () => {
    const { context, page } = await analyzer.newPage({ viewport: { width: 200, height: 200 } });
    try {
      await page.setContent("<body></body>");
      const images = await page.evaluate(() => {
        const draw = (offset: number) => {
          const canvas = document.createElement("canvas");
          canvas.width = 100; canvas.height = 100;
          const context = canvas.getContext("2d")!;
          context.fillStyle = "white"; context.fillRect(0, 0, 100, 100);
          context.strokeStyle = "black"; context.lineWidth = 1;
          context.beginPath(); context.moveTo(10 + offset, 90); context.lineTo(90 + offset, 10); context.stroke();
          return canvas.toDataURL("image/png");
        };
        return { first: draw(0), second: draw(1) };
      });
      const tolerant = await page.evaluate(diffScreenshotsInPage, {
        imageA: images.first, imageB: images.second, threshold: 30, colorMetric: "yiq", ignoreAntialiasing: true, cellSizePx: 100, maxRegions: 4,
      });
      const legacy = await page.evaluate(diffScreenshotsInPage, {
        imageA: images.first, imageB: images.second, threshold: 30, colorMetric: "rgbSum", ignoreAntialiasing: false, cellSizePx: 100, maxRegions: 4,
      });
      const v1Count = await page.evaluate(async ({ first, second, threshold }) => {
        const load = (source: string) => new Promise<HTMLImageElement>((resolve) => { const image = new Image(); image.onload = () => resolve(image); image.src = source; });
        const [a, b] = await Promise.all([load(first), load(second)]);
        const raster = (image: HTMLImageElement) => { const canvas=document.createElement('canvas'); canvas.width=100; canvas.height=100; const context=canvas.getContext('2d')!; context.drawImage(image,0,0); return context.getImageData(0,0,100,100).data; };
        const x=raster(a), y=raster(b); let count=0;
        for(let index=0;index<x.length;index+=4){if(Math.abs(x[index]!-y[index]!)+Math.abs(x[index+1]!-y[index+1]!)+Math.abs(x[index+2]!-y[index+2]!)>threshold)count+=1;}
        return count;
      }, { first: images.first, second: images.second, threshold: 30 });
      expect(tolerant.aaPixels).toBeGreaterThan(0);
      expect(tolerant.mismatchedPixels).toBeLessThan(legacy.mismatchedPixels);
      expect(legacy.mismatchedPixels).toBe(v1Count);
    } finally {
      await context.close();
    }
  }, 60_000);

  it("pairs top-level sections when page heights diverge", async () => {
    const page = (extra: string) => `<!doctype html><html><head><style>*{box-sizing:border-box}body{margin:0}header{height:80px;background:#123;color:white}.hero{height:240px;background:#def}.spacer{height:500px}footer{height:100px;background:#345;color:white}</style></head><body><header>Header</header><section class="hero">Hero</section>${extra}<footer>Footer</footer></body></html>`;
    const { baseUrl, server } = await serveFixture({ "/tall": page('<div class="spacer"></div>'), "/short": page("") });
    try {
      const result = await analyzer.compareReplica({ ...common(`${baseUrl}/tall`), replicaUrl: `${baseUrl}/short`, alignSections: true });
      expect(result.sections?.length).toBeGreaterThanOrEqual(2);
      expect(result.sections).toEqual(expect.arrayContaining([
        expect.objectContaining({ label: "header", matchPercent: expect.any(Number) }),
        expect.objectContaining({ label: "hero", matchPercent: expect.any(Number) }),
      ]));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);
});
