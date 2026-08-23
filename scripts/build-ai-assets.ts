import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { TOOL_CATALOG, buildServerInstructions } from "../src/tool-catalog.ts";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "..");

type ToolEntry = (typeof TOOL_CATALOG)[number];
type Profile = "workflow" | "full";

const profiles: readonly Profile[] = ["workflow", "full"];

const routes = [
  ["Replicate a complete page", "create_replication_kit", "Add specialized motion or breakpoint evidence only if needed, then run `compare_replica`."],
  ["Understand a page before choosing evidence", "analyze_site", "Follow with only the extractor needed for the unanswered question."],
  ["Inspect one component", "inspect_component", "Use `clone_section` only when standalone HTML, CSS, assets, and a screenshot are also needed."],
  ["Analyze supplied markup", "analyze_html", "Use this instead of navigating a live URL."],
  ["Recover responsive behavior", "extract_responsive", "Compare the replica at the same viewport widths."],
  ["Recover hidden UI states", "capture_interactions", "Inspect or clone the revealed target only if more detail is needed."],
  ["Understand animation definitions", "extract_animations", "Use `capture_motion` only when the observed timeline matters."],
  ["Record observed motion", "capture_motion", "Track the smallest useful selector set and trigger."],
  ["Understand a small multi-page product", "crawl_site", "Create a replication kit only for pages selected from the crawl."],
  ["Verify a replica", "compare_replica", "Fix the worst reported regions and compare again."],
] as const;

function inline(value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.map((item) => `\`${String(item)}\``).join(", ") : "None";
  if (value === undefined || value === null || value === "") return "None";
  return String(value).replace(/\s+/g, " ").trim();
}

function tableCell(value: unknown): string {
  return inline(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function sentence(value: unknown): string {
  const text = inline(value);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function fileBehavior(writesFiles: boolean): string {
  return writesFiles
    ? "Can write files; follow the tool's output-path contract"
    : "Returns evidence without filesystem writes";
}

function titleCase(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function profileTools(profile: Profile): readonly ToolEntry[] {
  return TOOL_CATALOG.filter((tool) => (tool.profiles as readonly Profile[]).includes(profile));
}

function groupedTools(): Array<[string, ToolEntry[]]> {
  const groups = new Map<string, ToolEntry[]>();
  for (const tool of TOOL_CATALOG) {
    const group = groups.get(tool.category) ?? [];
    group.push(tool);
    groups.set(tool.category, group);
  }
  return [...groups.entries()];
}

function assertCatalog(): void {
  const names = new Set<string>();
  for (const tool of TOOL_CATALOG) {
    if (names.has(tool.name)) throw new Error(`Duplicate tool catalog entry: ${tool.name}`);
    names.add(tool.name);
    if (!tool.profiles.includes("full")) {
      throw new Error(`Tool ${tool.name} must belong to the full profile`);
    }
  }

  for (const [, toolName] of routes) {
    if (!names.has(toolName)) throw new Error(`Routing table references missing tool: ${toolName}`);
  }
}

function routeProfiles(toolName: (typeof routes)[number][1]): string {
  const tool = TOOL_CATALOG.find((candidate) => candidate.name === toolName);
  if (!tool) throw new Error(`Routing table references missing tool: ${toolName}`);
  return inline(tool.profiles);
}

function routingTable(): string {
  return [
    "| Goal | Start with | Profiles | Then |",
    "| --- | --- | --- | --- |",
    ...routes.map(
      ([goal, tool, next]) =>
        `| ${tableCell(goal)} | \`${tool}\` | ${tableCell(routeProfiles(tool))} | ${tableCell(next)} |`,
    ),
  ].join("\n");
}

function profileSection(): string {
  return profiles
    .map((profile) => {
      const tools = profileTools(profile).map((tool) => `\`${tool.name}\``).join(", ");
      const guidance =
        profile === "workflow"
          ? "Use for routine agent work. It exposes the opinionated, low-overlap path through PicassoWeb."
          : "Use when a task needs a granular extractor that the workflow profile does not expose.";
      return `### \`${profile}\`\n\n${guidance}\n\nAdvertised tools: ${tools}.`;
    })
    .join("\n\n");
}

function catalogOverview(): string {
  return [
    "| Tool | Best for | Profiles | Cost | File behavior |",
    "| --- | --- | --- | --- | --- |",
    ...TOOL_CATALOG.map(
      (tool) =>
        `| \`${tool.name}\` | ${tableCell(tool.summary)} | ${tableCell(tool.profiles)} | ${tableCell(tool.cost)} | ${tableCell(fileBehavior(tool.writesFiles))} |`,
    ),
  ].join("\n");
}

function detailedCatalog(): string {
  return groupedTools()
    .map(([category, tools]) => {
      const entries = tools
        .map(
          (tool) => `### \`${tool.name}\` — ${tool.title}

${sentence(tool.summary)}

- Use when: ${sentence(tool.useWhen)}
- Avoid when: ${sentence(tool.avoidWhen)}
- Cost: ${sentence(tool.cost)}
- Session policy: \`${tool.sessionPolicy}\`
- File behavior: ${sentence(fileBehavior(tool.writesFiles))}
- Supersedes: ${inline(tool.supersedes)}
- Candidate follow-ups when evidence is missing: ${inline(tool.nextTools)}
- Profiles: ${inline(tool.profiles)}`,
        )
        .join("\n\n");
      return `## ${titleCase(category)}\n\n${entries}`;
    })
    .join("\n\n");
}

function filesystemTable(): string {
  return [
    "| Tool | File behavior |",
    "| --- | --- |",
    ...TOOL_CATALOG.map((tool) => `| \`${tool.name}\` | ${tableCell(fileBehavior(tool.writesFiles))} |`),
  ].join("\n");
}

function buildToolsMarkdown(version: string): string {
  return `# Tool reference

> Choose the smallest PicassoWeb tool that answers the current question. Use the replication kit for a complete-page build.

> **Generated file:** produced by \`scripts/build-ai-assets.ts\` from the v${version} tool catalog. Edit the catalog or generator, then regenerate; do not edit this file by hand.

PicassoWeb returns structured evidence from its internal Playwright runtime. The calling agent chooses PicassoWeb tools; it does not operate Playwright directly.

## Route the task

${routingTable()}

${buildServerInstructions("workflow")}

Do not parallelize expensive tools against the same URL. Start broad once, reuse saved evidence, and call a granular tool only for a remaining question.

## Tool profiles

Profiles control which tools a host advertises. They do not change the evidence returned by a tool. If the client does not expose profile selection, use the tools it advertises and never assume a hidden tool is callable.

${profileSection()}

## Catalog at a glance

${catalogOverview()}

## Filesystem behavior

Supplying a file path authorizes only the write described by that tool. Use absolute paths and keep generated evidence outside application source directories unless it should be versioned. A returned artifact is not proof that it was saved; confirm the tool's file result.

${filesystemTable()}

${detailedCatalog()}

## Next

- [Follow complete workflows](workflows.md)
- [Review security and limitations](security.md)
`;
}

function compactCatalog(): string {
  return groupedTools()
    .map(
      ([category, tools]) => `### ${titleCase(category)}

${tools
  .map(
    (tool) =>
      `- \`${tool.name}\` [${tool.profiles.join(", ")}; cost: ${inline(tool.cost)}; session: ${tool.sessionPolicy}; writes files: ${tool.writesFiles ? "yes" : "no"}] — ${sentence(tool.summary)} Use when: ${sentence(tool.useWhen)} Avoid when: ${sentence(tool.avoidWhen)}`,
  )
  .join("\n")}`,
    )
    .join("\n\n");
}

function buildLlmsText(version: string): string {
  return `# PicassoWeb MCP

> PicassoWeb v${version} turns rendered websites into structured replication evidence through a focused MCP tool surface backed internally by Playwright.

Use the generated tool reference for current routing, profiles, cost, session, and filesystem behavior. Agents call PicassoWeb tools; they do not operate its internal browser directly.

## Documentation

- [Project overview](https://blackridder22.github.io/PicassoWeb/index.md): Product summary and documentation map.
- [Quick start](https://blackridder22.github.io/PicassoWeb/guide/quickstart.md): Installation, MCP configuration, and tool-profile selection.
- [Tool reference](https://blackridder22.github.io/PicassoWeb/guide/tools.md): Generated catalog for all tools, routing rules, profiles, cost, and file behavior.
- [Replication workflows](https://blackridder22.github.io/PicassoWeb/guide/workflows.md): Complete-page, component, responsive, motion, multi-page, and verification workflows.
- [Security and limitations](https://blackridder22.github.io/PicassoWeb/guide/security.md): Network safeguards, local access, file writes, and operating limits.

## Agent resources

- [PicassoWeb skill](https://raw.githubusercontent.com/blackridder22/PicassoWeb/main/skills/picassoweb/SKILL.md): Version-matched tool routing and sequencing instructions.
- [Raw tool reference](https://raw.githubusercontent.com/blackridder22/PicassoWeb/main/docs/guide/tools.md): Direct Markdown source for agent retrieval.
- [Raw workflows](https://raw.githubusercontent.com/blackridder22/PicassoWeb/main/docs/guide/workflows.md): Direct Markdown source for replication procedures.
- [Raw security guide](https://raw.githubusercontent.com/blackridder22/PicassoWeb/main/docs/guide/security.md): Direct Markdown source for operating boundaries.

## Optional

- [GitHub repository](https://github.com/blackridder22/PicassoWeb): Source, issues, releases, and contribution history.
- [npm package](https://www.npmjs.com/package/picassoweb): Published package and installation metadata.
`;
}

function buildSkill(version: string): string {
  return `---
name: picassoweb
description: Use PicassoWeb MCP tools to inspect rendered websites, collect precise replication evidence, and verify replicas. Apply when choosing or sequencing PicassoWeb tools; do not use it for general-purpose browser automation.
metadata:
  short-description: Route PicassoWeb replication workflows
  version: "${version}"
---

<!-- Generated by scripts/build-ai-assets.ts from the PicassoWeb v${version} tool catalog. Do not edit by hand. -->

# PicassoWeb

Use the connected PicassoWeb MCP server as a task-level website evidence system. PicassoWeb owns its Playwright runtime; do not ask the agent to reproduce its internals with browser-control tools.

## Route first

${routingTable()}

${buildServerInstructions("workflow")}

Choose one starting route. Do not fan out several expensive tools against the same URL. Reuse a replication kit, clone, crawl, or saved artifact before requesting overlapping evidence.

## Profiles

${profileSection()}

Use only the tools advertised by the server. Do not infer that full-profile tools are available when they are absent.

## Tool catalog

${compactCatalog()}

## Files and evidence

Use absolute paths for requested writes. Keep evidence outside application source directories unless the user intends to version it. Distinguish evidence returned in the MCP response from evidence actually saved to disk, and verify the reported path before claiming a file exists.

## Completion

For implementation work, finish with \`compare_replica\` at the implementation viewport. Report remaining unstable content or visual-diff noise instead of treating a small score as proof of fidelity.
`;
}

async function packageVersion(): Promise<string> {
  const raw = await readFile(resolve(repositoryRoot, "package.json"), "utf8");
  const parsed = JSON.parse(raw) as { version?: unknown };
  if (typeof parsed.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(parsed.version)) {
    throw new Error("package.json must contain a valid semantic version");
  }
  return parsed.version;
}

async function writeGenerated(relativePath: string, content: string): Promise<void> {
  const destination = resolve(repositoryRoot, relativePath);
  const normalized = `${content.trimEnd()}\n`;
  await mkdir(dirname(destination), { recursive: true });

  let current: string | undefined;
  try {
    current = await readFile(destination, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  if (current !== normalized) await writeFile(destination, normalized, "utf8");
  process.stdout.write(`${current === normalized ? "unchanged" : "generated"} ${relativePath}\n`);
}

assertCatalog();
const version = await packageVersion();

await writeGenerated("docs/guide/tools.md", buildToolsMarkdown(version));
await writeGenerated("docs/llms.txt", buildLlmsText(version));
await writeGenerated("skills/picassoweb/SKILL.md", buildSkill(version));
