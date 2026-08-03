import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { assertUrlAllowed, isNonNetworkBrowserUrl } from "./network.js";

export type WaitUntil = "load" | "domcontentloaded" | "networkidle";

export interface BrowserPageOptions {
  viewport: { width: number; height: number };
  userAgent?: string | undefined;
}

export interface LoadedPage {
  context: BrowserContext;
  page: Page;
  requestedUrl: string;
  finalUrl: string;
  cssTexts: string[];
  warnings: string[];
}

export class BrowserManager {
  private browserPromise: Promise<Browser> | undefined;

  private getBrowser(): Promise<Browser> {
    if (!this.browserPromise) {
      const executablePath = process.env.CHROME_EXECUTABLE_PATH;
      this.browserPromise = chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ["--disable-dev-shm-usage", "--no-sandbox"],
      });
    }
    return this.browserPromise;
  }

  async newPage(options: BrowserPageOptions): Promise<{ context: BrowserContext; page: Page }> {
    const browser = await this.getBrowser();
    const context = await browser.newContext({
      viewport: options.viewport,
      ...(options.userAgent ? { userAgent: options.userAgent } : {}),
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    return { context, page };
  }

  async close(): Promise<void> {
    if (!this.browserPromise) return;
    const browser = await this.browserPromise;
    this.browserPromise = undefined;
    await browser.close();
  }
}

export async function loadRemotePage(
  manager: BrowserManager,
  input: {
    url: string;
    timeoutMs: number;
    waitUntil: WaitUntil;
    viewport: { width: number; height: number };
    userAgent?: string | undefined;
    allowPrivateNetwork: boolean;
    networkIdleBonusMs?: number | undefined;
  },
): Promise<LoadedPage> {
  const requested = await assertUrlAllowed(input.url, input.allowPrivateNetwork);
  const { context, page } = await manager.newPage(input);
  const cssTexts: string[] = [];
  const cssResponseTasks: Promise<void>[] = [];
  const warnings: string[] = [];
  let cssBytes = 0;
  const maxCssBytes = 5_000_000;
  const hostnameChecks = new Map<string, Promise<boolean>>();

  const isAllowed = async (url: string): Promise<boolean> => {
    if (isNonNetworkBrowserUrl(url)) return true;
    if (input.allowPrivateNetwork) return true;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const cached = hostnameChecks.get(parsed.hostname);
    if (cached) return cached;
    const check = assertUrlAllowed(parsed.origin, false)
      .then(() => true)
      .catch(() => false);
    hostnameChecks.set(parsed.hostname, check);
    return check;
  };

  await page.route("**/*", async (route) => {
    if (await isAllowed(route.request().url())) await route.continue();
    else await route.abort("blockedbyclient");
  });

  page.on("response", (response) => {
    const task = (async () => {
      try {
        const contentType = response.headers()["content-type"] ?? "";
        if (!contentType.toLowerCase().includes("text/css") || cssBytes >= maxCssBytes) return;
        const text = await response.text();
        cssBytes += Buffer.byteLength(text);
        if (cssBytes <= maxCssBytes) cssTexts.push(text);
      } catch {
        // Some cached, redirected, or browser-internal responses have no readable body.
      }
    })();
    cssResponseTasks.push(task);
  });

  try {
    await page.goto(requested.href, {
      timeout: input.timeoutMs,
      waitUntil: input.waitUntil,
    });
    const finalUrl = page.url();
    await assertUrlAllowed(finalUrl, input.allowPrivateNetwork);

    const networkIdleBonusMs = input.networkIdleBonusMs ?? 3_000;
    if (input.waitUntil !== "networkidle" && networkIdleBonusMs > 0) {
      await page.waitForLoadState("networkidle", { timeout: Math.min(networkIdleBonusMs, input.timeoutMs) }).catch(() => {
        warnings.push("The page still had active network requests when extraction began.");
      });
    }
    await Promise.allSettled(cssResponseTasks);

    return {
      context,
      page,
      requestedUrl: requested.href,
      finalUrl,
      cssTexts,
      warnings,
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function loadHtmlPage(
  manager: BrowserManager,
  input: {
    html: string;
    css?: string | undefined;
    baseUrl?: string | undefined;
    timeoutMs: number;
    viewport: { width: number; height: number };
  },
): Promise<LoadedPage> {
  const { context, page } = await manager.newPage({ viewport: input.viewport });
  await page.route("**/*", async (route) => {
    if (isNonNetworkBrowserUrl(route.request().url())) await route.continue();
    else await route.abort("blockedbyclient");
  });
  let html = input.html;
  if (input.baseUrl) {
    const baseTag = `<base href="${input.baseUrl.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">`;
    html = /<head[\s>]/i.test(html) ? html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`) : `${baseTag}${html}`;
  }
  if (input.css) {
    const style = `<style data-webcopy-injected>${input.css}</style>`;
    html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : `${style}${html}`;
  }

  try {
    await page.setContent(html, { timeout: input.timeoutMs, waitUntil: "load" });
    return {
      context,
      page,
      requestedUrl: input.baseUrl ?? "about:blank",
      finalUrl: page.url(),
      cssTexts: input.css ? [input.css] : [],
      warnings: [],
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}
