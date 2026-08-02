import { describe, expect, it } from "vitest";
import {
  CrawlFrontier,
  buildSiteMd,
  digestAnalysis,
  isLikelyHtmlPath,
  isSameOrigin,
  matchesPathPatterns,
  mergeSiteDesign,
  normalizeCrawlUrl,
  slugForUrl,
  type PageDesignDigest,
} from "../src/crawl.js";
import type { CrawledPage } from "../src/types.js";

describe("normalizeCrawlUrl", () => {
  it("strips hashes, collapses trailing slashes, and lowercases the host", () => {
    expect(normalizeCrawlUrl("https://Example.com/Docs/#intro", { stripQuery: true })).toBe("https://example.com/Docs");
    expect(normalizeCrawlUrl("https://example.com/", { stripQuery: true })).toBe("https://example.com/");
  });

  it("strips or keeps the query string as asked", () => {
    expect(normalizeCrawlUrl("https://example.com/a?page=2", { stripQuery: true })).toBe("https://example.com/a");
    expect(normalizeCrawlUrl("https://example.com/a?page=2", { stripQuery: false })).toBe("https://example.com/a?page=2");
  });

  it("rejects non-http(s) and unparsable URLs", () => {
    expect(normalizeCrawlUrl("mailto:hi@example.com", { stripQuery: true })).toBeNull();
    expect(normalizeCrawlUrl("javascript:void(0)", { stripQuery: true })).toBeNull();
    expect(normalizeCrawlUrl("not a url", { stripQuery: true })).toBeNull();
  });
});

describe("isSameOrigin", () => {
  it("compares scheme, host, and port", () => {
    expect(isSameOrigin("https://example.com/a", "https://example.com/b")).toBe(true);
    expect(isSameOrigin("https://example.com", "http://example.com")).toBe(false);
    expect(isSameOrigin("https://example.com", "https://www.example.com")).toBe(false);
  });
});

describe("matchesPathPatterns", () => {
  it("allows everything when include is empty", () => {
    expect(matchesPathPatterns("/anything", [], [])).toBe(true);
  });

  it("matches * globs case-insensitively and lets exclude win", () => {
    expect(matchesPathPatterns("/docs/intro", ["/docs/*"], [])).toBe(true);
    expect(matchesPathPatterns("/Docs/intro", ["/docs/*"], [])).toBe(true);
    expect(matchesPathPatterns("/blog/post", ["/docs/*"], [])).toBe(false);
    expect(matchesPathPatterns("/docs/legacy/x", ["/docs/*"], ["*legacy*"])).toBe(false);
  });
});

describe("isLikelyHtmlPath", () => {
  it("accepts extensionless, html, and unknown-extension paths", () => {
    expect(isLikelyHtmlPath("/docs/intro")).toBe(true);
    expect(isLikelyHtmlPath("/index.html")).toBe(true);
    expect(isLikelyHtmlPath("/page.php")).toBe(true);
  });

  it("rejects obvious asset extensions", () => {
    for (const pathName of ["/logo.svg", "/report.pdf", "/app.js", "/styles.css", "/robots.txt", "/font.woff2"]) {
      expect(isLikelyHtmlPath(pathName)).toBe(false);
    }
  });
});

describe("CrawlFrontier", () => {
  const make = (overrides: Partial<ConstructorParameters<typeof CrawlFrontier>[0]> = {}) =>
    new CrawlFrontier({
      startUrl: "https://example.com/",
      maxDepth: 2,
      include: [],
      exclude: [],
      stripQuery: true,
      ...overrides,
    });

  it("starts with the normalized start URL at depth 0 and dequeues BFS-style", () => {
    const frontier = make();
    expect(frontier.next()).toEqual({ url: "https://example.com/", depth: 0 });
    frontier.enqueue(["https://example.com/a", "https://example.com/b"], 0);
    frontier.enqueue(["https://example.com/a/child"], 1);
    expect(frontier.next()?.url).toBe("https://example.com/a");
    expect(frontier.next()?.url).toBe("https://example.com/b");
    expect(frontier.next()).toEqual({ url: "https://example.com/a/child", depth: 2 });
  });

  it("dedupes against enqueued and visited URLs, ignoring hash and query noise", () => {
    const frontier = make();
    frontier.next();
    frontier.markVisited("https://example.com/a");
    frontier.enqueue(["https://example.com/a#section", "https://example.com/a?utm_source=x", "https://example.com/b", "https://example.com/b/"], 0);
    expect(frontier.next()?.url).toBe("https://example.com/b");
    expect(frontier.next()).toBeUndefined();
  });

  it("drops off-origin links silently and records filtered links with reasons", () => {
    const frontier = make({ include: ["/docs/*"] });
    frontier.enqueue(
      ["https://other.com/docs/x", "https://example.com/docs/intro", "https://example.com/pricing", "https://example.com/logo.svg"],
      0,
    );
    frontier.next();
    expect(frontier.next()?.url).toBe("https://example.com/docs/intro");
    expect(frontier.next()).toBeUndefined();
    expect(frontier.skipped).toEqual([
      { url: "https://example.com/pricing", reason: "did not match include/exclude path patterns" },
      { url: "https://example.com/logo.svg", reason: "non-HTML file extension" },
    ]);
  });

  it("guards against crawl traps: depth cap, deep paths, repeated segments", () => {
    const frontier = make({ maxDepth: 1 });
    frontier.enqueue(["https://example.com/too-deep"], 1); // depth would be 2 > maxDepth
    frontier.enqueue(
      [
        `https://example.com/${Array.from({ length: 9 }, (_, index) => `s${index}`).join("/")}`,
        "https://example.com/a/b/a/b/a",
      ],
      0,
    );
    frontier.next();
    expect(frontier.next()).toBeUndefined();
    expect(frontier.skipped.map((entry) => entry.reason)).toEqual([
      "path deeper than 8 segments (possible crawl trap)",
      "path segment repeated more than twice (possible crawl trap)",
    ]);
  });

  it("rejects over-long URLs when queries are kept", () => {
    const frontier = make({ stripQuery: false });
    frontier.next();
    frontier.enqueue([`https://example.com/q?${"x".repeat(2_100)}`], 0);
    expect(frontier.next()).toBeUndefined();
    expect(frontier.skipped[0]?.reason).toBe("URL longer than 2000 characters (possible crawl trap)");
  });

  it("rejects a non-http start URL", () => {
    expect(() => make({ startUrl: "ftp://example.com" })).toThrow(/Not a crawlable/);
  });
});

describe("slugForUrl", () => {
  it("maps paths to filesystem-safe slugs with collision suffixes", () => {
    const taken = new Set<string>();
    expect(slugForUrl("https://example.com/", taken)).toBe("home");
    expect(slugForUrl("https://example.com/docs/intro", taken)).toBe("docs-intro");
    expect(slugForUrl("https://example.com/docs/intro/", taken)).toBe("docs-intro-2");
    expect(slugForUrl("https://example.com/über/café", taken)).toMatch(/^[a-z0-9-]+$/);
  });
});

function digest(url: string, overrides: Partial<PageDesignDigest> = {}): PageDesignDigest {
  return {
    url,
    title: url,
    colors: ["#111111", "#3366FF"],
    fonts: ["Inter"],
    tokens: [{ name: "--brand", value: "#3366FF" }],
    componentTypes: ["button"],
    ...overrides,
  };
}

describe("mergeSiteDesign", () => {
  it("separates shared tokens (>=2 pages) from per-page uniques", () => {
    const summary = mergeSiteDesign([
      digest("https://example.com/"),
      digest("https://example.com/pricing", { colors: ["#111111", "#00FF88"], tokens: [{ name: "--brand", value: "#3366FF" }, { name: "--pricing-accent", value: "#00FF88" }] }),
    ]);
    expect(summary.sharedColors).toEqual([{ color: "#111111", pages: 2 }]);
    expect(summary.sharedFonts).toEqual([{ family: "Inter", pages: 2 }]);
    expect(summary.sharedTokens).toEqual([{ name: "--brand", value: "#3366FF", pages: 2 }]);
    expect(summary.perPageUnique).toEqual([
      { url: "https://example.com/", colors: ["#3366FF"], fonts: [], tokens: [] },
      { url: "https://example.com/pricing", colors: ["#00FF88"], fonts: [], tokens: ["--pricing-accent"] },
    ]);
  });

  it("treats a single-page crawl's tokens as shared", () => {
    const summary = mergeSiteDesign([digest("https://example.com/")]);
    expect(summary.sharedColors.map((entry) => entry.color)).toEqual(["#111111", "#3366FF"]);
    expect(summary.perPageUnique).toHaveLength(1); // still listed as page-unique detail
  });

  it("ranks shared colors by page count", () => {
    const summary = mergeSiteDesign([
      digest("a", { colors: ["#AAAAAA", "#BBBBBB"] }),
      digest("b", { colors: ["#BBBBBB"] }),
      digest("c", { colors: ["#BBBBBB", "#AAAAAA"] }),
    ]);
    expect(summary.sharedColors.map((entry) => entry.color)).toEqual(["#BBBBBB", "#AAAAAA"]);
  });
});

describe("digestAnalysis", () => {
  it("extracts colors, first font families, tokens, and component types", () => {
    const analysis = {
      metadata: { title: "Home" },
      colors: [{ color: "#123456" }],
      typography: { fonts: [{ family: '"Inter", sans-serif' }] },
      tokens: [{ name: "--x", value: "1px", kind: "other" }],
      components: [{ type: "card" }],
    };
    const result = digestAnalysis("https://example.com/", analysis as never);
    expect(result).toEqual({
      url: "https://example.com/",
      title: "Home",
      colors: ["#123456"],
      fonts: ["Inter"],
      tokens: [{ name: "--x", value: "1px" }],
      componentTypes: ["card"],
    });
  });
});

describe("buildSiteMd", () => {
  it("renders inventory, shared system, next steps, and failures", () => {
    const pages: CrawledPage[] = [
      {
        url: "https://example.com/",
        finalUrl: "https://example.com/",
        title: "Home",
        depth: 0,
        status: "ok",
        sections: [{ label: "hero", name: ".hero", bounds: { x: 0, y: 0, width: 1440, height: 600 } }],
        colors: ["#111111"],
        fonts: ["Inter"],
        componentTypes: ["button"],
        linksFound: 12,
        outputPath: "crawl/pages/home",
      },
      {
        url: "https://example.com/broken",
        finalUrl: "https://example.com/broken",
        title: "",
        depth: 1,
        status: "failed",
        error: "net::ERR_FAILED",
        sections: [],
        colors: [],
        fonts: [],
        componentTypes: [],
        linksFound: 0,
      },
    ];
    const markdown = buildSiteMd({
      startUrl: "https://example.com/",
      origin: "https://example.com",
      pages,
      summary: mergeSiteDesign([digest("https://example.com/")]),
      files: ["crawl/site.json", "crawl/SITE.md"],
    });
    expect(markdown).toContain("# Site crawl: https://example.com");
    expect(markdown).toContain("- Home — https://example.com/ (depth 0)");
    expect(markdown).toContain("sections: hero");
    expect(markdown).toContain("https://example.com/broken — failed: net::ERR_FAILED");
    expect(markdown).toContain("Run create_replication_kit on each page you intend to rebuild, starting with https://example.com/");
    expect(markdown).toContain("- crawl/site.json");
  });
});
