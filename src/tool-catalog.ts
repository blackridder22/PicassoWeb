export type ToolName =
  | "analyze_site"
  | "analyze_html"
  | "inspect_component"
  | "capture_screenshot"
  | "extract_assets"
  | "extract_animations"
  | "extract_layout"
  | "clone_section"
  | "capture_interactions"
  | "extract_responsive"
  | "compare_replica"
  | "create_replication_kit"
  | "capture_motion"
  | "crawl_site";

export type ToolProfile = "workflow" | "full";

export type ToolCategory =
  | "discovery"
  | "component"
  | "visual"
  | "assets"
  | "motion"
  | "layout"
  | "responsive"
  | "verification"
  | "replication"
  | "site";

export type ToolCost = "light" | "standard" | "heavy";

export type ToolSessionPolicy =
  | "offline-document"
  | "single-url"
  | "multi-viewport"
  | "dual-page"
  | "site-crawl";

export interface ToolDefinition {
  readonly name: ToolName;
  readonly title: string;
  readonly summary: string;
  readonly category: ToolCategory;
  readonly useWhen: string;
  readonly avoidWhen: string;
  readonly cost: ToolCost;
  readonly writesFiles: boolean;
  readonly sessionPolicy: ToolSessionPolicy;
  readonly supersedes: readonly ToolName[];
  readonly nextTools: readonly ToolName[];
  readonly profiles: readonly ToolProfile[];
}

const WORKFLOW_AND_FULL = ["workflow", "full"] as const;
const FULL_ONLY = ["full"] as const;

export const TOOL_CATALOG = [
  {
    name: "analyze_site",
    title: "Analyze website design",
    summary: "Extract design tokens, typography, CSS variables, primitives, and reusable component families.",
    category: "discovery",
    useWhen: "you need a design-system overview of one page without creating a replication folder",
    avoidWhen: "you need a complete full-page build package; use create_replication_kit once instead",
    cost: "standard",
    writesFiles: false,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["inspect_component", "clone_section", "extract_responsive"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "analyze_html",
    title: "Analyze HTML and CSS",
    summary: "Render supplied markup and extract the same design-system data as a remote page analysis.",
    category: "discovery",
    useWhen: "you need to inspect generated, offline, or test HTML that you already have",
    avoidWhen: "the source is a live URL; use analyze_site, inspect_component, or create_replication_kit",
    cost: "standard",
    writesFiles: false,
    sessionPolicy: "offline-document",
    supersedes: [],
    nextTools: [],
    profiles: FULL_ONLY,
  },
  {
    name: "inspect_component",
    title: "Inspect website component",
    summary: "Return targeted computed styles, cascade rules, variables, box geometry, fonts, and interaction states.",
    category: "component",
    useWhen: "you need an exact style and state X-ray of a known element, role, or text target",
    avoidWhen: "you need portable HTML, scoped CSS, assets, and a screenshot; use clone_section",
    cost: "light",
    writesFiles: false,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["clone_section", "capture_motion", "compare_replica"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "capture_screenshot",
    title: "Capture website screenshot",
    summary: "Capture a viewport, full page, or selected element as an image the agent can inspect.",
    category: "visual",
    useWhen: "you only need visual evidence or a reference image of a page or element",
    avoidWhen: "you need the full implementation package; create_replication_kit already includes screenshots",
    cost: "light",
    writesFiles: true,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["inspect_component", "compare_replica"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "extract_assets",
    title: "Extract website assets",
    summary: "Download original images, SVGs, fonts, videos, favicons, and backgrounds with a usage manifest.",
    category: "assets",
    useWhen: "you specifically need the original asset files from one page",
    avoidWhen: "you are starting a full-page replica; create_replication_kit already downloads assets",
    cost: "standard",
    writesFiles: true,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["clone_section", "create_replication_kit"],
    profiles: FULL_ONLY,
  },
  {
    name: "extract_animations",
    title: "Extract website animations",
    summary: "Extract declared keyframes, transitions, timings, scroll effects, WAAPI records, and generated CSS.",
    category: "motion",
    useWhen: "you need static motion definitions and replication-ready CSS",
    avoidWhen: "you need to observe JS-driven movement over time; use capture_motion",
    cost: "standard",
    writesFiles: false,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["capture_motion", "compare_replica"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "extract_layout",
    title: "Extract website layout tree",
    summary: "Return a bounded layout tree with sections, scroll containers, positioning, stacking, grid, and flex detail.",
    category: "layout",
    useWhen: "you specifically need structural geometry for a page or subtree",
    avoidWhen: "you need a full replication package or multiple viewport widths",
    cost: "standard",
    writesFiles: false,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["inspect_component", "extract_responsive"],
    profiles: FULL_ONLY,
  },
  {
    name: "clone_section",
    title: "Clone a website section",
    summary: "Return cleaned HTML, scoped CSS, dependencies, assets, and an optional screenshot for one section.",
    category: "component",
    useWhen: "you need a portable implementation package for one known section",
    avoidWhen: "you need an entire page; use create_replication_kit",
    cost: "standard",
    writesFiles: true,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["capture_motion", "compare_replica"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "capture_interactions",
    title: "Capture hidden interactive UI",
    summary: "Operate common triggers and capture menus, dialogs, tabs, accordions, and other revealed UI.",
    category: "component",
    useWhen: "important UI is hidden behind interactions and you do not yet know its selectors",
    avoidWhen: "you already know the target component or need continuous motion sampling",
    cost: "heavy",
    writesFiles: true,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["inspect_component", "clone_section", "capture_motion"],
    profiles: FULL_ONLY,
  },
  {
    name: "extract_responsive",
    title: "Extract responsive behavior",
    summary: "Compare media rules and layout trees across requested viewport widths, with optional screenshots.",
    category: "responsive",
    useWhen: "you need breakpoints and concrete layout changes across screen sizes",
    avoidWhen: "one viewport is enough or a complete kit with desktop and mobile captures is the goal",
    cost: "heavy",
    writesFiles: true,
    sessionPolicy: "multi-viewport",
    supersedes: [],
    nextTools: ["inspect_component", "compare_replica"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "compare_replica",
    title: "Compare replica against original",
    summary: "Run a deterministic perceptual diff and attribute the worst visual mismatches to elements and styles.",
    category: "verification",
    useWhen: "a replica exists and you need evidence-driven visual verification or a same-page noise-floor check",
    avoidWhen: "you have not implemented a replica yet",
    cost: "heavy",
    writesFiles: false,
    sessionPolicy: "dual-page",
    supersedes: [],
    nextTools: ["inspect_component"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "create_replication_kit",
    title: "Create a full replication kit",
    summary: "Write screenshots, assets, design data, layout trees, animations, and a replication guide in one pass.",
    category: "replication",
    useWhen: "you need a broad first-pass package for reproducing a complete page",
    avoidWhen: "you only need one component, one screenshot, or a quick design overview",
    cost: "heavy",
    writesFiles: true,
    sessionPolicy: "multi-viewport",
    supersedes: [
      "analyze_site",
      "capture_screenshot",
      "extract_assets",
      "extract_layout",
    ],
    nextTools: ["extract_responsive", "extract_animations", "capture_motion", "compare_replica"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "capture_motion",
    title: "Capture motion over time",
    summary: "Sample frames, live animations, and numeric style curves after load, scroll, hover, or click.",
    category: "motion",
    useWhen: "you need to observe actual motion, especially JS-driven animation",
    avoidWhen: "declared CSS and WAAPI definitions are sufficient; use extract_animations",
    cost: "heavy",
    writesFiles: true,
    sessionPolicy: "single-url",
    supersedes: [],
    nextTools: ["inspect_component", "compare_replica"],
    profiles: WORKFLOW_AND_FULL,
  },
  {
    name: "crawl_site",
    title: "Crawl a site's design system",
    summary: "Merge design evidence from bounded same-origin pages into a site-wide system and page inventory.",
    category: "site",
    useWhen: "the goal spans several pages and you need shared versus page-specific design patterns",
    avoidWhen: "one page is the target; analyze or create a kit for that page instead",
    cost: "heavy",
    writesFiles: true,
    sessionPolicy: "site-crawl",
    supersedes: [],
    nextTools: ["create_replication_kit"],
    profiles: FULL_ONLY,
  },
] as const satisfies readonly ToolDefinition[];

export const TOOL_NAMES = TOOL_CATALOG.map((definition) => definition.name) as [ToolName, ...ToolName[]];

const TOOL_DEFINITIONS = new Map<ToolName, ToolDefinition>(
  TOOL_CATALOG.map((definition) => [definition.name, definition]),
);

const SESSION_LABELS: Readonly<Record<ToolSessionPolicy, string>> = {
  "offline-document": "renders supplied markup without navigating to a remote URL",
  "single-url": "uses one browser page for one URL",
  "multi-viewport": "captures one URL at multiple viewport states",
  "dual-page": "loads the original and comparison target",
  "site-crawl": "loads several bounded same-origin pages",
};

export function getToolDefinition(name: ToolName): ToolDefinition {
  const definition = TOOL_DEFINITIONS.get(name);
  if (!definition) {
    throw new Error(`Unknown PicassoWeb tool: ${String(name)}`);
  }
  return definition;
}

export function isToolEnabled(name: ToolName, profile: ToolProfile): boolean {
  return getToolDefinition(name).profiles.includes(profile);
}

export function isToolProfile(value: unknown): value is ToolProfile {
  return value === "workflow" || value === "full";
}

export function buildToolDescription(name: ToolName): string {
  const definition = getToolDefinition(name);
  const supersedes = definition.supersedes.length
    ? ` Replaces these separate first-pass calls: ${definition.supersedes.join(", ")}.`
    : "";
  const next = definition.nextTools.length
    ? ` Possible follow-ups if evidence is still missing: ${definition.nextTools.join(", ")}.`
    : "";
  const filePolicy = definition.writesFiles ? "May write files when an output path is provided." : "Does not write files.";

  return [
    `Use this when ${definition.useWhen}.`,
    `Avoid it when ${definition.avoidWhen}.`,
    definition.summary,
    `Cost: ${definition.cost}. Session: ${SESSION_LABELS[definition.sessionPolicy]}. ${filePolicy}`,
    `${supersedes}${next}`.trim(),
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildServerInstructions(profile: ToolProfile): string {
  const enabled = TOOL_CATALOG.filter((definition) =>
    (definition.profiles as readonly ToolProfile[]).includes(profile),
  ).map((definition) => definition.name);
  const fullOnlyRoute = profile === "full"
    ? "For several same-origin pages, use crawl_site first, then create_replication_kit only for pages selected for replication."
    : "The workflow profile intentionally hides granular and multi-page tools; switch to the full profile only when the goal requires them.";

  return [
    `PicassoWeb ${profile} profile: choose the single tool that matches the user's current goal.`,
    "Do not shotgun several extraction tools. Start with one high-level call, inspect its result, then use only the missing follow-up.",
    "For a complete page replica, call create_replication_kit once. Do not also call analyze_site, capture_screenshot, extract_assets, or extract_layout for the same first pass.",
    "A replication kit is broad, not exhaustive: follow with extract_responsive, extract_animations, or capture_motion one at a time only when the page needs deeper breakpoint or motion evidence.",
    "For a page design overview without files, use analyze_site. For visual evidence only, use capture_screenshot.",
    "For one component, use inspect_component first; use clone_section only when portable HTML, CSS, assets, or a section screenshot are needed.",
    "For declared motion definitions and replication CSS, use extract_animations. For observed or JS-driven motion over time, use capture_motion.",
    "For breakpoint and cross-width behavior, use extract_responsive.",
    "After a replica exists, use compare_replica to verify it and inspect only the reported mismatches.",
    fullOnlyRoute,
    "Never call PicassoWeb tools in parallel for the same URL. Run same-URL calls sequentially so they do not fan out into duplicate browser sessions.",
    "When a tool can write files, use an explicit absolute path in the user's scoped workspace. Returned, written, and visually verified evidence are different states.",
    `Enabled tools: ${enabled.join(", ")}.`,
  ].join("\n");
}
