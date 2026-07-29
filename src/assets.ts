import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext } from "playwright";
import { assertUrlAllowed } from "./network.js";
import type { AssetManifestEntry, AssetRef, AssetType } from "./types.js";

const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/svg+xml": ".svg",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
  "font/ttf": ".ttf",
  "font/otf": ".otf",
  "application/font-woff": ".woff",
  "application/font-woff2": ".woff2",
  "application/vnd.ms-fontobject": ".eot",
};

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_{2,}/g, "_").slice(0, 80);
}

export function fileNameFor(url: string, contentType: string, taken: Set<string>): string {
  let base = "asset";
  let extension = "";
  try {
    const parsed = new URL(url);
    const raw = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? "");
    if (raw) {
      const dot = raw.lastIndexOf(".");
      if (dot > 0) {
        base = sanitizeSegment(raw.slice(0, dot));
        extension = sanitizeSegment(raw.slice(dot));
      } else {
        base = sanitizeSegment(raw);
      }
    }
  } catch {
    // Fall back to the hash-only name below.
  }
  if (!extension) {
    extension = CONTENT_TYPE_EXTENSIONS[contentType.split(";")[0]?.trim().toLowerCase() ?? ""] ?? "";
  }
  if (!base) base = "asset";
  const hash = createHash("sha1").update(url).digest("hex").slice(0, 8);
  let candidate = `${base}-${hash}${extension}`;
  let counter = 1;
  while (taken.has(candidate)) {
    candidate = `${base}-${hash}-${counter}${extension}`;
    counter += 1;
  }
  taken.add(candidate);
  return candidate;
}

export interface DownloadResult {
  assetsDir: string;
  manifest: AssetManifestEntry[];
  inlineSvgs: Array<{ file: string; selector: string; markup: string }>;
  skipped: Array<{ url: string; reason: string }>;
  warnings: string[];
}

/**
 * Download the referenced assets into `<outputDir>/assets/`, running the SSRF guard on
 * every URL, deduping by URL, and writing a `manifest.json` mapping files to their
 * original source and the selectors that use them.
 */
export async function downloadAssets(input: {
  context: BrowserContext;
  assets: AssetRef[];
  inlineSvgs: Array<{ selector: string; markup: string }>;
  outputDir: string;
  allowPrivateNetwork: boolean;
  maxAssets: number;
  maxBytesPerAsset: number;
}): Promise<DownloadResult> {
  const assetsDir = path.resolve(input.outputDir, "assets");
  await mkdir(assetsDir, { recursive: true });

  // Merge refs that point at the same URL.
  const byUrl = new Map<string, { type: AssetType; url: string; usedBy: Set<string>; alt?: string; width?: number; height?: number }>();
  for (const ref of input.assets) {
    if (!ref.url) continue;
    const existing = byUrl.get(ref.url);
    if (existing) {
      existing.usedBy.add(ref.selector);
      if (!existing.alt && ref.alt) existing.alt = ref.alt;
      if (!existing.width && ref.width) existing.width = ref.width;
      if (!existing.height && ref.height) existing.height = ref.height;
    } else {
      byUrl.set(ref.url, {
        type: ref.type,
        url: ref.url,
        usedBy: new Set([ref.selector]),
        ...(ref.alt ? { alt: ref.alt } : {}),
        ...(ref.width ? { width: ref.width } : {}),
        ...(ref.height ? { height: ref.height } : {}),
      });
    }
  }

  const manifest: AssetManifestEntry[] = [];
  const skipped: DownloadResult["skipped"] = [];
  const warnings: string[] = [];
  const taken = new Set<string>();

  const entries = [...byUrl.values()].slice(0, input.maxAssets);
  if (byUrl.size > input.maxAssets) {
    warnings.push(`Asset download limited to ${input.maxAssets} of ${byUrl.size} unique URLs.`);
  }

  for (const entry of entries) {
    try {
      await assertUrlAllowed(entry.url, input.allowPrivateNetwork);
    } catch (error) {
      skipped.push({ url: entry.url, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    try {
      const response = await input.context.request.get(entry.url, { timeout: 20_000 });
      if (!response.ok()) {
        skipped.push({ url: entry.url, reason: `HTTP ${response.status()}` });
        continue;
      }
      const contentType = response.headers()["content-type"] ?? "";
      const body = await response.body();
      if (body.byteLength > input.maxBytesPerAsset) {
        skipped.push({ url: entry.url, reason: `Exceeds maxBytesPerAsset (${body.byteLength} bytes)` });
        continue;
      }
      const file = fileNameFor(entry.url, contentType, taken);
      await writeFile(path.join(assetsDir, file), body);
      manifest.push({
        file,
        type: entry.type,
        originalUrl: entry.url,
        bytes: body.byteLength,
        ...(contentType ? { contentType } : {}),
        ...(entry.width ? { width: entry.width } : {}),
        ...(entry.height ? { height: entry.height } : {}),
        ...(entry.alt ? { alt: entry.alt } : {}),
        usedBy: [...entry.usedBy],
      });
    } catch (error) {
      skipped.push({ url: entry.url, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  // Inline SVGs are saved as standalone files and also returned to the caller.
  const inlineSvgs: DownloadResult["inlineSvgs"] = input.inlineSvgs
    .slice(0, input.maxAssets)
    .map((svg, index) => ({ file: `inline-${String(index + 1).padStart(3, "0")}.svg`, selector: svg.selector, markup: svg.markup }));
  await Promise.all(inlineSvgs.map((svg) => writeFile(path.join(assetsDir, svg.file), svg.markup)));

  await writeFile(
    path.join(assetsDir, "manifest.json"),
    JSON.stringify({ assets: manifest, inlineSvgs: inlineSvgs.map(({ file, selector }) => ({ file, selector })), skipped }, null, 2),
  );

  return { assetsDir, manifest, inlineSvgs, skipped, warnings };
}
