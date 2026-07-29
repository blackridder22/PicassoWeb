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
  check("server publishes 12 tools", tools.length === 12, tools.map((tool) => tool.name).join(", "));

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
} finally {
  await client.close();
}

console.log(failures === 0 ? "\nCOLD TEST PASSED" : `\nCOLD TEST FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
