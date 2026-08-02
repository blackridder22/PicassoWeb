import type { CrawledPage, SiteAnalysis, SiteDesignSummary } from "./types.js";

/**
 * Canonical form of a URL for frontier dedupe and display: http(s) only, no hash,
 * lowercase host, no default port, collapsed trailing slash (root keeps its "/").
 */
export function normalizeCrawlUrl(input: string, options: { stripQuery: boolean }): string | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.hash = "";
  if (options.stripQuery) url.search = "";
  url.hostname = url.hostname.toLowerCase();
  let pathname = url.pathname.replace(/\/{2,}/g, "/");
  if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
  url.pathname = pathname;
  return url.href;
}

export function isSameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

/** Case-insensitive glob match ("*" wildcard) on path+query. Exclude wins over include. */
export function matchesPathPatterns(pathAndQuery: string, include: string[], exclude: string[]): boolean {
  if (exclude.some((pattern) => globToRegExp(pattern).test(pathAndQuery))) return false;
  if (!include.length) return true;
  return include.some((pattern) => globToRegExp(pattern).test(pathAndQuery));
}

const NON_HTML_EXTENSIONS = new Set([
  "pdf", "zip", "gz", "tar", "dmg", "exe",
  "png", "jpg", "jpeg", "gif", "svg", "webp", "avif", "ico",
  "mp3", "mp4", "webm", "mov", "avi",
  "css", "js", "mjs", "json", "xml", "rss", "atom", "txt", "map", "wasm",
  "woff", "woff2", "ttf", "otf", "eot",
]);

export function isLikelyHtmlPath(pathname: string): boolean {
  const last = pathname.split("/").pop() ?? "";
  const dot = last.lastIndexOf(".");
  if (dot <= 0) return true;
  return !NON_HTML_EXTENSIONS.has(last.slice(dot + 1).toLowerCase());
}

export interface FrontierItem {
  url: string;
  depth: number;
}

interface FrontierOptions {
  startUrl: string;
  maxDepth: number;
  include: string[];
  exclude: string[];
  stripQuery: boolean;
}

const MAX_SKIP_RECORDS = 100;

/**
 * BFS URL frontier with crawl-trap guards. Off-origin and non-http links are dropped
 * silently (they are expected and numerous); pattern/extension/trap rejections are
 * recorded in `skipped` so the caller can loosen its filters deliberately.
 */
export class CrawlFrontier {
  private readonly queue: FrontierItem[] = [];
  private readonly enqueued = new Set<string>();
  private readonly visited = new Set<string>();
  private readonly origin: string;
  readonly skipped: Array<{ url: string; reason: string }> = [];

  constructor(private readonly options: FrontierOptions) {
    const start = normalizeCrawlUrl(options.startUrl, { stripQuery: options.stripQuery });
    if (!start) throw new Error(`Not a crawlable http(s) URL: ${options.startUrl}`);
    this.origin = new URL(start).origin;
    this.queue.push({ url: start, depth: 0 });
    this.enqueued.add(start);
  }

  private skip(url: string, reason: string): void {
    this.enqueued.add(url); // don't re-evaluate (or re-report) the same rejection
    if (this.skipped.length < MAX_SKIP_RECORDS) this.skipped.push({ url, reason });
  }

  enqueue(links: string[], fromDepth: number): void {
    const depth = fromDepth + 1;
    if (depth > this.options.maxDepth) return;
    for (const link of links) {
      const normalized = normalizeCrawlUrl(link, { stripQuery: this.options.stripQuery });
      if (!normalized || this.enqueued.has(normalized) || this.visited.has(normalized)) continue;
      const url = new URL(normalized);
      if (url.origin !== this.origin) continue;
      if (normalized.length > 2_000) {
        this.skip(normalized.slice(0, 200), "URL longer than 2000 characters (possible crawl trap)");
        continue;
      }
      if (!isLikelyHtmlPath(url.pathname)) {
        this.skip(normalized, "non-HTML file extension");
        continue;
      }
      const segments = url.pathname.split("/").filter(Boolean);
      if (segments.length > 8) {
        this.skip(normalized, "path deeper than 8 segments (possible crawl trap)");
        continue;
      }
      const counts = new Map<string, number>();
      let repeated = false;
      for (const segment of segments) {
        const count = (counts.get(segment) ?? 0) + 1;
        counts.set(segment, count);
        if (count > 2) repeated = true;
      }
      if (repeated) {
        this.skip(normalized, "path segment repeated more than twice (possible crawl trap)");
        continue;
      }
      if (!matchesPathPatterns(url.pathname + url.search, this.options.include, this.options.exclude)) {
        this.skip(normalized, "did not match include/exclude path patterns");
        continue;
      }
      this.enqueued.add(normalized);
      this.queue.push({ url: normalized, depth });
    }
  }

  next(): FrontierItem | undefined {
    return this.queue.shift();
  }

  markVisited(url: string): void {
    const normalized = normalizeCrawlUrl(url, { stripQuery: this.options.stripQuery });
    if (normalized) this.visited.add(normalized);
  }

  isVisited(url: string): boolean {
    const normalized = normalizeCrawlUrl(url, { stripQuery: this.options.stripQuery });
    return normalized ? this.visited.has(normalized) : false;
  }
}

/** Filesystem-safe folder name for a crawled page: "/" -> "home", "/docs/intro" -> "docs-intro". */
export function slugForUrl(url: string, taken: Set<string>): string {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname;
  } catch {
    // keep the root default
  }
  const base =
    pathname === "/"
      ? "home"
      : pathname
          .split("/")
          .filter(Boolean)
          .join("-")
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/-{2,}/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 60) || "page";
  let slug = base;
  let suffix = 2;
  while (taken.has(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  taken.add(slug);
  return slug;
}

/** The slice of a page's SiteAnalysis that participates in the site-wide merge. */
export interface PageDesignDigest {
  url: string;
  title: string;
  colors: string[];
  fonts: string[];
  tokens: Array<{ name: string; value: string }>;
  componentTypes: string[];
}

export function digestAnalysis(url: string, analysis: SiteAnalysis): PageDesignDigest {
  return {
    url,
    title: analysis.metadata.title,
    colors: analysis.colors.slice(0, 24).map((color) => color.color),
    fonts: analysis.typography.fonts.map(
      (font) => font.family.split(",")[0]?.trim().replace(/^["']|["']$/g, "") ?? font.family,
    ),
    tokens: analysis.tokens.slice(0, 200).map((token) => ({ name: token.name, value: token.value })),
    componentTypes: analysis.components.map((component) => component.type),
  };
}

interface SharedCount {
  pages: number;
  firstIndex: number;
  value?: string;
}

function countAcrossPages(perPage: string[][]): Map<string, SharedCount> {
  const counts = new Map<string, SharedCount>();
  let running = 0;
  for (const page of perPage) {
    for (const item of new Set(page)) {
      const existing = counts.get(item);
      if (existing) existing.pages += 1;
      else counts.set(item, { pages: 1, firstIndex: running });
      running += 1;
    }
  }
  return counts;
}

function ranked(counts: Map<string, SharedCount>, threshold: number): Array<[string, SharedCount]> {
  return [...counts.entries()]
    .filter(([, count]) => count.pages >= threshold)
    .sort((a, b) => b[1].pages - a[1].pages || a[1].firstIndex - b[1].firstIndex);
}

/**
 * Merge per-page digests into a site-wide design system. "Shared" means present on at
 * least two pages (or on the only page of a one-page crawl); per-page uniques are the
 * tokens seen on exactly one page.
 */
export function mergeSiteDesign(digests: PageDesignDigest[]): SiteDesignSummary {
  const threshold = digests.length > 1 ? 2 : 1;

  const colorCounts = countAcrossPages(digests.map((digest) => digest.colors));
  const fontCounts = countAcrossPages(digests.map((digest) => digest.fonts));
  const componentCounts = countAcrossPages(digests.map((digest) => digest.componentTypes));

  const tokenCounts = countAcrossPages(digests.map((digest) => digest.tokens.map((token) => token.name)));
  for (const digest of digests) {
    for (const token of digest.tokens) {
      const entry = tokenCounts.get(token.name);
      if (entry && entry.value === undefined) entry.value = token.value;
    }
  }

  const perPageUnique = digests
    .map((digest) => ({
      url: digest.url,
      colors: digest.colors.filter((color) => colorCounts.get(color)?.pages === 1).slice(0, 12),
      fonts: digest.fonts.filter((font) => fontCounts.get(font)?.pages === 1).slice(0, 6),
      tokens: digest.tokens
        .map((token) => token.name)
        .filter((name) => tokenCounts.get(name)?.pages === 1)
        .slice(0, 20),
    }))
    .filter((page) => page.colors.length || page.fonts.length || page.tokens.length);

  return {
    sharedColors: ranked(colorCounts, threshold).slice(0, 24).map(([color, count]) => ({ color, pages: count.pages })),
    sharedFonts: ranked(fontCounts, threshold).slice(0, 12).map(([family, count]) => ({ family, pages: count.pages })),
    sharedTokens: ranked(tokenCounts, threshold)
      .slice(0, 100)
      .map(([name, count]) => ({ name, value: count.value ?? "", pages: count.pages })),
    componentTypes: ranked(componentCounts, 1).map(([type, count]) => ({ type, pages: count.pages })),
    perPageUnique,
  };
}

export interface SiteMdData {
  startUrl: string;
  origin: string;
  pages: CrawledPage[];
  summary: SiteDesignSummary;
  files: string[];
}

/** Render the crawl's SITE.md — the entry point an agent reads before replicating a site. */
export function buildSiteMd(data: SiteMdData): string {
  const lines: string[] = [];
  const okPages = data.pages.filter((page) => page.status === "ok");

  lines.push(`# Site crawl: ${data.origin}`);
  lines.push("");
  lines.push(`- Start URL: ${data.startUrl}`);
  lines.push(`- ${okPages.length} page(s) crawled, ${data.pages.length - okPages.length} failed or duplicate`);
  lines.push("");

  lines.push("## How to use this crawl");
  lines.push("");
  lines.push("1. Read the page inventory below to understand the site's structure and which templates repeat.");
  lines.push("2. Use the shared design system for site-wide colors, fonts, and CSS variables — build these once, reuse everywhere.");
  lines.push("3. Per-page uniques list what only one page uses; treat those as page-level styles, not global ones.");
  lines.push("4. Each `crawl/pages/<slug>/` folder has that page's design.json, layout.json, and viewport screenshot.");
  lines.push("");

  lines.push("## Pages");
  lines.push("");
  for (const page of data.pages) {
    if (page.status !== "ok") {
      lines.push(`- ${page.url} — ${page.status}${page.error ? `: ${page.error}` : ""}`);
      continue;
    }
    lines.push(`- ${page.title || page.finalUrl} — ${page.finalUrl} (depth ${page.depth})`);
    if (page.sections.length) {
      lines.push(`  - sections: ${page.sections.map((section) => section.label).join(", ")}`);
    }
    if (page.outputPath) lines.push(`  - files: ${page.outputPath}/`);
  }
  lines.push("");

  lines.push("## Shared design system");
  lines.push("");
  lines.push(
    `- Colors: ${data.summary.sharedColors.map((entry) => `${entry.color} (${entry.pages}p)`).join(", ") || "none shared"}`,
  );
  lines.push(
    `- Fonts: ${data.summary.sharedFonts.map((entry) => `${entry.family} (${entry.pages}p)`).join(", ") || "none shared"}`,
  );
  lines.push(`- ${data.summary.sharedTokens.length} shared CSS variables (see site.json)`);
  if (data.summary.componentTypes.length) {
    lines.push(`- Component families: ${data.summary.componentTypes.map((entry) => `${entry.type} (${entry.pages}p)`).join(", ")}`);
  }
  lines.push("");

  if (data.summary.perPageUnique.length) {
    lines.push("## Per-page uniques");
    lines.push("");
    for (const page of data.summary.perPageUnique) {
      const parts: string[] = [];
      if (page.colors.length) parts.push(`colors ${page.colors.join(", ")}`);
      if (page.fonts.length) parts.push(`fonts ${page.fonts.join(", ")}`);
      if (page.tokens.length) parts.push(`${page.tokens.length} tokens`);
      lines.push(`- ${page.url}: ${parts.join("; ")}`);
    }
    lines.push("");
  }

  lines.push("## Next steps");
  lines.push("");
  lines.push(`1. Run create_replication_kit on each page you intend to rebuild, starting with ${data.startUrl}.`);
  lines.push("2. Verify each rebuilt page against its original with compare_replica and iterate.");
  lines.push("");

  lines.push("## Crawl contents");
  lines.push("");
  for (const file of data.files) lines.push(`- ${file}`);
  lines.push("");

  return lines.join("\n");
}
