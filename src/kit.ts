import type {
  AnimationExtraction,
  AssetManifestEntry,
  LayoutNode,
  ReplicationKitSummary,
  SiteAnalysis,
} from "./types.js";

export interface KitData {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  design: SiteAnalysis;
  layoutDesktop: LayoutNode | null;
  layoutMobile: LayoutNode | null;
  animations: Pick<AnimationExtraction, "keyframes" | "animatedElements" | "scrollReveals" | "libraries">;
  manifest: AssetManifestEntry[];
  inlineSvgCount: number;
  skippedAssets: number;
  files: string[];
}

export function summarizeKit(data: KitData): ReplicationKitSummary {
  return {
    topColors: data.design.colors.slice(0, 8).map((color) => color.color),
    fonts: data.design.typography.fonts.map((font) => font.family.split(",")[0]?.trim().replace(/^["']|["']$/g, "") ?? font.family),
    componentTypes: data.design.components.map((component) => component.type),
    layoutSections: (data.layoutDesktop?.children ?? [])
      .map((node) => node.section ?? node.tag)
      .slice(0, 20),
    keyframes: data.animations.keyframes.length,
    animatedElements: data.animations.animatedElements.length,
    scrollReveals: data.animations.scrollReveals.length,
    libraries: data.animations.libraries.map((library) => library.name),
    assetsDownloaded: data.manifest.length,
    inlineSvgs: data.inlineSvgCount,
    skippedAssets: data.skippedAssets,
  };
}

/** Render the kit's REPLICATE.md — the entry point an agent reads before rebuilding the page. */
export function buildReplicateMd(data: KitData): string {
  const summary = summarizeKit(data);
  const lines: string[] = [];

  lines.push(`# Replication kit: ${data.title || data.url}`);
  lines.push("");
  lines.push(`- Source: ${data.url}`);
  lines.push(`- Captured at ${data.viewport.width}x${data.viewport.height}`);
  lines.push("");
  lines.push("## How to use this kit");
  lines.push("");
  lines.push("1. Look at `screenshots/` first — they are the ground truth for what the page looks like.");
  lines.push("2. Build the page structure from `layout.json` (per-section tree with flex/grid styles and bounds).");
  lines.push("3. Use the design tokens in `design.json` for colors, typography, spacing, radii, and shadows.");
  lines.push("4. Reference files in `assets/` directly (see `assets/manifest.json` for where each is used). Do not redraw logos or icons — the originals are here.");
  lines.push("5. Recreate motion from `animations.json`: @keyframes are ready to paste; scroll reveals list each element's initial and final styles.");
  lines.push("6. Compare your result against the original with the `compare_replica` tool and iterate until it matches.");
  lines.push("");

  lines.push("## Design system");
  lines.push("");
  lines.push(`- Top colors: ${summary.topColors.join(", ") || "none captured"}`);
  lines.push(`- Fonts: ${summary.fonts.join(", ") || "none captured"}`);
  const styleCount = data.design.typography.textStyles.length;
  lines.push(`- ${styleCount} distinct text styles, ${data.design.tokens.length} CSS variables (see design.json)`);
  if (summary.componentTypes.length) {
    lines.push(`- Component families: ${summary.componentTypes.join(", ")}`);
  }
  lines.push("");

  lines.push("## Page structure");
  lines.push("");
  if (data.layoutDesktop?.children?.length) {
    for (const node of data.layoutDesktop.children) {
      const label = node.section ?? node.tag;
      const name = node.id ? `#${node.id}` : node.classes?.length ? `.${node.classes[0]}` : node.tag;
      lines.push(`- ${label}: \`${name}\` (${node.bounds.width}x${node.bounds.height} at y=${node.bounds.y})`);
    }
  } else {
    lines.push("- See layout.json.");
  }
  if (data.layoutMobile) {
    lines.push("");
    lines.push("Mobile layout captured separately in layout.json under `mobile`.");
  }
  lines.push("");

  lines.push("## Motion");
  lines.push("");
  if (summary.keyframes || summary.animatedElements || summary.scrollReveals || summary.libraries.length) {
    if (summary.keyframes) lines.push(`- ${summary.keyframes} @keyframes definitions: ${data.animations.keyframes.slice(0, 10).map((frame) => frame.name).join(", ")}`);
    if (summary.animatedElements) lines.push(`- ${summary.animatedElements} elements with animations/transitions`);
    if (summary.scrollReveals) lines.push(`- ${summary.scrollReveals} scroll-reveal effects (initial → final styles in animations.json)`);
    if (summary.libraries.length) lines.push(`- Animation libraries detected: ${summary.libraries.join(", ")} — reproduce those effects with the same library.`);
  } else {
    lines.push("- No animations detected.");
  }
  lines.push("");

  lines.push("## Assets");
  lines.push("");
  lines.push(`- ${summary.assetsDownloaded} files downloaded, ${summary.inlineSvgs} inline SVGs saved${summary.skippedAssets ? `, ${summary.skippedAssets} skipped` : ""}.`);
  for (const entry of data.manifest.slice(0, 12)) {
    lines.push(`- \`assets/${entry.file}\` (${entry.type}) — used by ${entry.usedBy.slice(0, 2).join(", ") || "n/a"}`);
  }
  if (data.manifest.length > 12) lines.push(`- …and ${data.manifest.length - 12} more in assets/manifest.json`);
  lines.push("");

  lines.push("## Kit contents");
  lines.push("");
  for (const file of data.files) lines.push(`- ${file}`);
  lines.push("");

  return lines.join("\n");
}
