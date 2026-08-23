import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import * as z from "zod/v4";
import type { DesignAnalyzer } from "../src/analyzer.js";
import { createServer } from "../src/server.js";
import { TOOL_CATALOG, type ToolName } from "../src/tool-catalog.js";
import { toolOutputShape } from "../src/tool-output-schemas.js";
import { imageResult, textResult } from "../src/tools/shared/server-utils.js";

const cleanups: Array<() => Promise<void>> = [];

function siteAnalysisFixture() {
  return {
    metadata: {
      requestedUrl: "https://example.com",
      finalUrl: "https://example.com/",
      title: "Example",
      description: "",
      language: "en",
      viewport: { width: 1_440, height: 900 },
      analyzedElements: 1,
      totalElements: 1,
      truncated: false,
      analyzedAt: "2026-08-22T00:00:00.000Z",
    },
    colors: [],
    typography: { fonts: [], textStyles: [] },
    components: [],
    tokens: [],
    primitives: { borderRadii: [], shadows: [], spacing: [] },
    warnings: ["example warning"],
  };
}

afterEach(async () => {
  await Promise.allSettled(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe("MCP contract", () => {
  it("keeps catalog relationships valid and every tool available in full", () => {
    const names = new Set<ToolName>(TOOL_CATALOG.map((definition) => definition.name));

    expect(names.size).toBe(14);
    for (const definition of TOOL_CATALOG) {
      expect(definition.profiles).toContain("full");
      expect(definition.supersedes.every((name) => names.has(name))).toBe(true);
      expect(definition.nextTools.every((name) => names.has(name))).toBe(true);
    }
    const kit = TOOL_CATALOG.find((definition) => definition.name === "create_replication_kit");
    expect(kit?.supersedes).toEqual(["analyze_site", "capture_screenshot", "extract_assets", "extract_layout"]);
    expect(kit?.nextTools).toEqual(["extract_responsive", "extract_animations", "capture_motion", "compare_replica"]);
  });

  it("rejects invalid programmatic tool profiles", () => {
    expect(() => createServer(undefined, { toolProfile: "invalid" as never })).toThrow(
      "Invalid PicassoWeb tool profile 'invalid'",
    );
  });

  it("publishes the full design inspection toolset", async () => {
    const { server, close } = createServer();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    cleanups.push(async () => {
      await client.close();
      await server.close();
      await close();
    });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.listTools();

    expect(client.getServerVersion()?.version).toBe("0.10.1");
    expect(client.getInstructions()).toContain("choose the single tool that matches the user's current goal");
    expect(client.getInstructions()).toContain("Never call PicassoWeb tools in parallel for the same URL");

    expect(result.tools.map((tool) => tool.name)).toEqual([
      "analyze_site",
      "analyze_html",
      "inspect_component",
      "capture_screenshot",
      "extract_assets",
      "extract_animations",
      "extract_layout",
      "clone_section",
      "capture_interactions",
      "extract_responsive",
      "compare_replica",
      "create_replication_kit",
      "capture_motion",
      "crawl_site",
    ]);

    // Tools that only read stay read-only; tools that can write files (assets,
    // screenshots, clones, kits) are not.
    const byName = new Map(result.tools.map((tool) => [tool.name, tool] as const));
    for (const tool of result.tools) {
      expect(tool.description).toMatch(/^Use this when /);
      expect(tool.description).toContain("Avoid it when ");
      expect(tool.outputSchema.properties).toHaveProperty("result");
      expect(tool.outputSchema.properties).toHaveProperty("guidance");
      expect(tool._meta?.["picassoweb/tool"]).toEqual(
        expect.objectContaining({ cost: expect.any(String), sessionPolicy: expect.any(String) }),
      );
    }
    for (const name of ["analyze_site", "analyze_html", "inspect_component", "extract_animations", "extract_layout", "compare_replica"]) {
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(true);
    }
    for (const name of ["capture_screenshot", "extract_assets", "clone_section", "create_replication_kit", "extract_responsive", "capture_interactions", "capture_motion", "crawl_site"]) {
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(false);
    }
  });

  it("offers a focused workflow profile without changing the full default", async () => {
    const { server, close } = createServer(undefined, { toolProfile: "workflow" });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    cleanups.push(async () => {
      await client.close();
      await server.close();
      await close();
    });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.listTools();

    expect(result.tools.map((tool) => tool.name)).toEqual([
      "analyze_site",
      "inspect_component",
      "capture_screenshot",
      "extract_animations",
      "clone_section",
      "extract_responsive",
      "compare_replica",
      "create_replication_kit",
      "capture_motion",
    ]);
    expect(client.getInstructions()).toContain("PicassoWeb workflow profile");
    expect(client.getInstructions()).toContain("intentionally hides granular and multi-page tools");
  });

  it("returns schema-valid structured guidance while preserving JSON as the first text block", () => {
    const value = siteAnalysisFixture();
    const result = textResult("analyze_site", value);

    expect(z.object(toolOutputShape("analyze_site")).safeParse(result.structuredContent).success).toBe(true);
    expect(result.content).toHaveLength(1);
    expect(JSON.parse(result.content[0]?.text ?? "null")).toEqual(value);
    expect(result.structuredContent.guidance).toEqual(
      expect.objectContaining({
        tool: "analyze_site",
        nextTools: ["inspect_component", "clone_section", "extract_responsive"],
        warnings: ["example warning"],
      }),
    );

    const image = imageResult("capture_screenshot", {
      metadata: value.metadata,
      mode: "viewport",
      mimeType: "image/png",
      bytes: 1,
      warnings: [],
    }, [{ mimeType: "image/png", data: "AA==" }]);
    expect(image.content).toHaveLength(2);
    expect(image.content.at(-1)?.type).toBe("text");
  });

  it("validates a successful tool response through the MCP output schema", async () => {
    const analyzer = {
      analyzeSite: async () => siteAnalysisFixture(),
      close: async () => undefined,
    } as unknown as DesignAnalyzer;
    const { server, close } = createServer(analyzer, { toolProfile: "workflow" });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    cleanups.push(async () => {
      await client.close();
      await server.close();
      await close();
    });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.callTool({
      name: "analyze_site",
      arguments: { url: "https://example.com" },
    });

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual(
      expect.objectContaining({
        result: expect.objectContaining({ metadata: expect.objectContaining({ title: "Example" }) }),
        guidance: expect.objectContaining({ tool: "analyze_site", cost: "standard" }),
      }),
    );
  });

  it("rejects capture_motion hover/click triggers without a selector before launching Chromium", async () => {
    const { server, close } = createServer();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    cleanups.push(async () => {
      await client.close();
      await server.close();
      await close();
    });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.callTool({
      name: "capture_motion",
      arguments: { url: "https://example.com", trigger: "hover" },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: expect.stringContaining("requires a selector") }),
      ]),
    );
  });

  it("rejects compare_replica without a replica source before launching Chromium", async () => {
    const { server, close } = createServer();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    cleanups.push(async () => {
      await client.close();
      await server.close();
      await close();
    });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.callTool({
      name: "compare_replica",
      arguments: { originalUrl: "https://example.com" },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: expect.stringContaining("exactly one of replicaUrl or replicaPath") }),
      ]),
    );
  });

  it("returns a tool error for a blocked local URL without launching Chromium", async () => {
    const { server, close } = createServer();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    cleanups.push(async () => {
      await client.close();
      await server.close();
      await close();
    });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.callTool({
      name: "analyze_site",
      arguments: { url: "http://localhost:3000" },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: expect.stringContaining("blocked by default") }),
      ]),
    );
  });
});
