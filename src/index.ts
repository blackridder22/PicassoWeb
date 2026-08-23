#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, PICASSOWEB_VERSION } from "./server.js";
import { isToolProfile, type ToolProfile } from "./tool-catalog.js";

function readToolProfile(args: string[], env: NodeJS.ProcessEnv): ToolProfile {
  const inline = args.find((argument) => argument.startsWith("--tools="))?.slice("--tools=".length);
  const flagIndex = args.indexOf("--tools");
  if (flagIndex >= 0 && !args[flagIndex + 1]) {
    throw new Error("--tools requires either 'workflow' or 'full'");
  }
  const selected = inline ?? (flagIndex >= 0 ? args[flagIndex + 1] : undefined) ?? env.PICASSOWEB_TOOLS ?? "full";
  if (!isToolProfile(selected)) {
    throw new Error(`Invalid PicassoWeb tool profile '${selected}'. Use 'workflow' or 'full'.`);
  }
  return selected;
}

const args = process.argv.slice(2);
if (args.includes("--help")) {
  process.stdout.write(
    "PicassoWeb MCP\n\nUsage: picassoweb [--tools workflow|full]\nEnvironment: PICASSOWEB_TOOLS=workflow|full\n",
  );
  process.exit(0);
}
if (args.includes("--version")) {
  process.stdout.write(`${PICASSOWEB_VERSION}\n`);
  process.exit(0);
}

let toolProfile: ToolProfile;
try {
  toolProfile = readToolProfile(args, process.env);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`picassoweb: ${message}\n`);
  process.exit(1);
}
const { server, close } = createServer(undefined, { toolProfile });
let shuttingDown = false;

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await close().catch(() => undefined);
  await server.close().catch(() => undefined);
}

process.once("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`picassoweb-mcp v${PICASSOWEB_VERSION} is running on stdio (${toolProfile} tools)`);
