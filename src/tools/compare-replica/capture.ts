import type { Page } from "playwright";
import type { CompareOptions } from "./run.js";

async function waitForFonts(page: Page, timeoutMs = 3_000): Promise<void> {
  await page.evaluate(async (timeout) => {
    if (!("fonts" in document)) return;
    await Promise.race([document.fonts.ready, new Promise<void>((resolve) => setTimeout(resolve, timeout))]);
  }, timeoutMs).catch(() => undefined);
}

async function autoScrollPage(page: Page, maxScrolls: number): Promise<void> {
  await page.evaluate(async (steps) => {
    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    for (let index = 0; index < steps; index += 1) {
      const before = window.scrollY;
      window.scrollBy(0, Math.max(300, Math.floor(window.innerHeight * 0.8)));
      await pause(120);
      if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2 || window.scrollY === before) break;
    }
    window.scrollTo(0, 0);
    await pause(60);
  }, maxScrolls);
}

export async function captureForCompare(
  page: Page,
  options: Pick<CompareOptions, "fullPage" | "maxHeightPx" | "viewport" | "autoScroll" | "maxScrolls">,
  warnings: string[],
): Promise<{ data: string; width: number; height: number; pageHeight: number }> {
  await page.emulateMedia({ reducedMotion: "reduce" }).catch(() => undefined);
  if (options.autoScroll) await autoScrollPage(page, options.maxScrolls);
  await waitForFonts(page);
  await page.evaluate(async () => {
    await Promise.race([
      Promise.all([...document.images].map((image) => image.decode().catch(() => undefined))),
      new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
    ]);
  }).catch(() => warnings.push("Some images could not be confirmed decoded before capture."));

  await page.evaluate(() => {
    for (const video of document.querySelectorAll("video")) video.pause();
    for (const animation of document.getAnimations()) {
      try {
        animation.pause();
        animation.currentTime = 0;
      } catch {
        // Scroll/view timelines can reject currentTime writes.
      }
    }
    window.scrollTo(0, 0);
  }).catch(() => undefined);
  await page.addStyleTag({
    content: [
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
      "html{scroll-behavior:auto!important;scrollbar-width:none!important}",
      "*{scrollbar-width:none!important}",
      "*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}",
    ].join(""),
  }).catch(() => {
    warnings.push("Could not inject deterministic capture styles (likely CSP); the diff may include motion or scrollbars.");
  });
  await page.evaluate(() => {
    const frozen = () => 0;
    Object.defineProperty(window, "requestAnimationFrame", { configurable: true, value: frozen });
    Object.defineProperty(window, "cancelAnimationFrame", { configurable: true, value: () => undefined });
  }).catch(() => warnings.push("requestAnimationFrame could not be frozen; selfCheck can measure the remaining noise."));
  await page.waitForTimeout(150);

  const dims = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }));
  const height = options.fullPage ? Math.min(dims.height, options.maxHeightPx) : options.viewport.height;
  const buffer = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: options.viewport.width, height } });
  return { data: buffer.toString("base64"), width: options.viewport.width, height, pageHeight: dims.height };
}
