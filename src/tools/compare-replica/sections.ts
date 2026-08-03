import type { Page } from "playwright";
import type { LayoutNode } from "../extract-layout/types.js";
import { diffScreenshotsInPage, type ColorMetric } from "./diff.js";
import type { CompareResult } from "./types.js";

interface SectionCandidate {
  label: string;
  y: number;
  height: number;
}

/** Self-contained because it runs via page.evaluate. */
async function cropPairInPage(input: {
  imageA: string;
  imageB: string;
  width: number;
  a: { y: number; height: number };
  b: { y: number; height: number };
}): Promise<{ imageA: string; imageB: string }> {
  const load = (source: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode section screenshot."));
    image.src = source;
  });
  const [first, second] = await Promise.all([load(input.imageA), load(input.imageB)]);
  const height = Math.max(1, Math.min(input.a.height, input.b.height));
  const crop = (image: HTMLImageElement, y: number): string => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(input.width, image.naturalWidth);
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(image, 0, y, canvas.width, height, 0, 0, canvas.width, height);
    return canvas.toDataURL("image/png");
  };
  return { imageA: crop(first, input.a.y), imageB: crop(second, input.b.y) };
}

function candidates(root: LayoutNode | null, screenshotHeight: number): SectionCandidate[] {
  if (!root) return [];
  let nodes = root.children?.length ? root.children : [root];
  const explicit = nodes.filter((node) => node.section);
  if (explicit.length) nodes = explicit;
  return nodes.map((node, index) => ({
    label: node.section ?? node.id ?? node.classes?.[0] ?? `${node.tag}-${index + 1}`,
    y: Math.max(0, Math.round(node.bounds.y)),
    height: Math.max(1, Math.min(Math.round(node.bounds.height), screenshotHeight - Math.max(0, Math.round(node.bounds.y)))),
  })).filter((section) => section.y < screenshotHeight && section.height > 0);
}

function pairSections(original: SectionCandidate[], replica: SectionCandidate[]): Array<{ original: SectionCandidate; replica: SectionCandidate }> {
  const used = new Set<number>();
  const pairs: Array<{ original: SectionCandidate; replica: SectionCandidate }> = [];
  for (const source of original) {
    let index = replica.findIndex((candidate, candidateIndex) => !used.has(candidateIndex) && candidate.label === source.label);
    if (index < 0) index = replica.findIndex((_, candidateIndex) => !used.has(candidateIndex));
    if (index < 0) break;
    used.add(index);
    pairs.push({ original: source, replica: replica[index]! });
  }
  return pairs;
}

export async function compareAlignedSections(
  diffPage: Page,
  originalLayout: LayoutNode | null,
  replicaLayout: LayoutNode | null,
  shots: {
    original: { data: string; width: number; height: number };
    replica: { data: string; width: number; height: number };
  },
  options: { threshold: number; colorMetric: ColorMetric; ignoreAntialiasing: boolean },
): Promise<NonNullable<CompareResult["sections"]>> {
  const pairs = pairSections(candidates(originalLayout, shots.original.height), candidates(replicaLayout, shots.replica.height));
  const sections: NonNullable<CompareResult["sections"]> = [];
  for (const pair of pairs) {
    const cropped = await diffPage.evaluate(cropPairInPage, {
      imageA: `data:image/png;base64,${shots.original.data}`,
      imageB: `data:image/png;base64,${shots.replica.data}`,
      width: Math.min(shots.original.width, shots.replica.width),
      a: { y: pair.original.y, height: pair.original.height },
      b: { y: pair.replica.y, height: pair.replica.height },
    });
    const diff = await diffPage.evaluate(diffScreenshotsInPage, {
      imageA: cropped.imageA,
      imageB: cropped.imageB,
      threshold: options.threshold,
      colorMetric: options.colorMetric,
      ignoreAntialiasing: options.ignoreAntialiasing,
      cellSizePx: 200,
      maxRegions: 0,
    });
    const matchPercent = diff.totalPixels ? Math.round((1 - diff.mismatchedPixels / diff.totalPixels) * 10_000) / 100 : 0;
    sections.push({
      label: pair.original.label,
      original: { y: pair.original.y, height: pair.original.height },
      replica: { y: pair.replica.y, height: pair.replica.height },
      matchPercent,
    });
  }
  return sections;
}
