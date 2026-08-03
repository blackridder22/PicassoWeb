#!/usr/bin/env node
// Cold end-to-end smoke test: spawns the BUILT server (node dist/index.js) as a real
// stdio MCP server and drives it through the MCP protocol like any client would.
// Usage: node scripts/cold-test.mjs [url]  (default https://getbootstrap.com/)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = process.argv[2] ?? "https://getbootstrap.com/";
let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
};
const parse = (result) => JSON.parse(result.content.find((item) => item.type === "text").text);

const transport = new StdioClientTransport({
  command: "node",
  args: [path.join(repoRoot, "dist", "index.js")],
  cwd: repoRoot,
});
const client = new Client({ name: "picassoweb-cold-test", version: "1.0.0" });
await client.connect(transport);

try {
  const { tools } = await client.listTools();
  check("server publishes 14 tools", tools.length === 14, tools.map((tool) => tool.name).join(", "));

  const t0 = Date.now();
  const analyze = parse(await client.callTool({ name: "analyze_site", arguments: { url, maxElements: 1500 } }));
  const coldMs = Date.now() - t0;
  check("analyze_site returns colors + fonts", analyze.colors.length > 0 && analyze.typography.fonts.length > 0, `${coldMs}ms cold`);

  const t1 = Date.now();
  const layout = parse(await client.callTool({ name: "extract_layout", arguments: { url, maxNodes: 150 } }));
  const warmMs = Date.now() - t1;
  const cacheHit = layout.warnings.some((warning) => warning.includes("cached browser session"));
  check("extract_layout reuses the cached session", cacheHit, `${warmMs}ms warm vs ${coldMs}ms cold`);
  check("warm call is at least 2x faster", warmMs * 2 < coldMs, `${coldMs}ms → ${warmMs}ms`);

  // v0.10 inspect_component anchor
  const inspectStarted = Date.now();
  const inspection = parse(await client.callTool({
    name: "inspect_component",
    arguments: { url, selector: "a", maxMatches: 2, includeStates: false },
  }));
  check(
    "inspect_component returns matched cascade rules",
    inspection.elements.length > 0 && inspection.elements[0].matchedRules.length > 0,
    `${Date.now() - inspectStarted}ms`,
  );

  // v0.10 extract_animations anchor
  const animations = parse(await client.callTool({
    name: "extract_animations",
    arguments: { url, maxElements: 1_500, includeScrollEffects: false, includeGeneratedCss: false },
  }));
  check(
    "extract_animations joins CSS and live motion inventories",
    Array.isArray(animations.waapiAnimations) && animations.keyframes.every((frame) => Array.isArray(frame.usedBy)),
    `${animations.keyframes.length} keyframes, ${animations.waapiAnimations.length} live animations`,
  );

  // v0.10 extract_layout anchor — the session-reuse and warm-speed checks above stay authoritative.

  const interactions = parse(
    await client.callTool({
      name: "capture_interactions",
      arguments: { url, viewportWidth: 390, viewportHeight: 844, maxTriggers: 5, maxInlineScreenshots: 1 },
    }),
  );
  const revealedCount = interactions.interactions.reduce((sum, entry) => sum + entry.revealed.length, 0);
  check(
    "capture_interactions reveals hidden UI at mobile width",
    interactions.triggersFound > 0 && revealedCount > 0,
    `${interactions.triggersFound} triggers, ${revealedCount} revealed elements`,
  );
  const first = interactions.interactions[0];
  if (first) {
    console.log(`      e.g. "${first.trigger.text || first.trigger.selector}" (${first.trigger.reason}) revealed: ${first.revealed.map((r) => r.selector).slice(0, 3).join(" | ")}`);
  }

  const motion = parse(
    await client.callTool({
      name: "capture_motion",
      arguments: { url, trigger: "load", samples: 4, intervalMs: 150, maxInlineFrames: 0 },
    }),
  );
  check(
    "capture_motion samples a frame strip",
    motion.frames.length === 4,
    `${motion.frames.length} frames, ${motion.animations.length} WAAPI animations, ${motion.trackedElements.length} moving elements`,
  );

  const crawl = parse(await client.callTool({ name: "crawl_site", arguments: { url, maxPages: 2 } }));
  check(
    "crawl_site merges a site-wide design system",
    crawl.pagesCrawled >= 1 && crawl.designSystem.sharedColors.length > 0,
    `${crawl.pagesCrawled} pages, ${crawl.designSystem.sharedColors.length} shared colors, ${crawl.skipped.length} skipped links`,
  );

  // v0.10 compare_replica anchor
  const selfCheck = parse(await client.callTool({
    name: "compare_replica",
    arguments: { originalUrl: url, selfCheck: true, fullPage: false, autoScroll: false },
  }));
  check(
    "compare_replica self-check measures the live noise floor",
    Boolean(selfCheck.determinismCheck) && selfCheck.matchPercent > 90,
    `${selfCheck.matchPercent}% match, ${selfCheck.aaPixels} AA pixels`,
  );
} finally {
  await client.close();
}

console.log(failures === 0 ? "\nCOLD TEST PASSED" : `\nCOLD TEST FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
