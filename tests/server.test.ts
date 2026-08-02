import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.allSettled(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe("MCP contract", () => {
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
    for (const name of ["analyze_site", "analyze_html", "inspect_component", "extract_animations", "extract_layout", "compare_replica"]) {
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(true);
    }
    for (const name of ["capture_screenshot", "extract_assets", "clone_section", "create_replication_kit", "extract_responsive", "capture_interactions", "capture_motion", "crawl_site"]) {
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(false);
    }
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
