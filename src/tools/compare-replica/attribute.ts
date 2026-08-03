import type { Page } from "playwright";
import { INSPECT_STYLE_PROPS } from "../shared/style-props.js";
import type { CompareResult } from "./types.js";

type Region = CompareResult["worstRegions"][number];
type Attribution = NonNullable<Region["attribution"]>;

interface PointRequest {
  regionIndex: number;
  x: number;
  absoluteY: number;
}

interface PointResult {
  regionIndex: number;
  selector?: string;
  styles?: Record<string, string>;
}

/** Self-contained because it runs via page.evaluate. */
function inspectPointsInPage(input: {
  scrollY: number;
  points: PointRequest[];
  styleProperties: readonly string[];
}): PointResult[] {
  window.scrollTo(0, input.scrollY);
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].slice(0, 2);
      if (classes.length) part += classes.map((name) => `.${CSS.escape(name)}`).join("");
      else if (cur.parentElement) {
        const siblings = [...cur.parentElement.children].filter((sibling) => sibling.tagName === cur.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      current = cur.parentElement;
    }
    return parts.join(" > ");
  };
  return input.points.map((point) => {
    const viewportY = point.absoluteY - input.scrollY;
    const element = document.elementsFromPoint(point.x, viewportY).find((candidate) => {
      const tag = candidate.tagName.toLowerCase();
      return tag !== "html" && tag !== "body";
    });
    if (!element) return { regionIndex: point.regionIndex };
    const style = getComputedStyle(element);
    return {
      regionIndex: point.regionIndex,
      selector: selectorFor(element),
      styles: Object.fromEntries(input.styleProperties.map((property) => [property, style.getPropertyValue(property)])),
    };
  });
}

async function samplePage(
  page: Page,
  regions: Region[],
  viewport: { width: number; height: number },
  pageHeight: number,
): Promise<PointResult[][]> {
  const buckets = new Map<number, PointRequest[]>();
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  for (let regionIndex = 0; regionIndex < regions.length; regionIndex += 1) {
    const region = regions[regionIndex]!;
    const insetX = Math.min(12, Math.max(1, region.width / 4));
    const insetY = Math.min(12, Math.max(1, region.height / 4));
    const points = [
      [region.x + region.width / 2, region.y + region.height / 2],
      [region.x + insetX, region.y + insetY],
      [region.x + region.width - insetX, region.y + insetY],
      [region.x + insetX, region.y + region.height - insetY],
      [region.x + region.width - insetX, region.y + region.height - insetY],
    ];
    for (const [rawX, rawY] of points) {
      const x = clamp(Math.round(rawX!), 0, viewport.width - 1);
      const absoluteY = clamp(Math.round(rawY!), 0, Math.max(0, pageHeight - 1));
      const scrollY = clamp(Math.floor(absoluteY / viewport.height) * viewport.height, 0, Math.max(0, pageHeight - viewport.height));
      const list = buckets.get(scrollY) ?? [];
      list.push({ regionIndex, x, absoluteY });
      buckets.set(scrollY, list);
    }
  }
  const results: PointResult[][] = regions.map(() => []);
  for (const [scrollY, points] of buckets) {
    const sampled = await page.evaluate(inspectPointsInPage, { scrollY, points, styleProperties: INSPECT_STYLE_PROPS });
    for (const sample of sampled) results[sample.regionIndex]!.push(sample);
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
  return results;
}

function majority(samples: PointResult[]): PointResult | undefined {
  const counts = new Map<string, number>();
  for (const sample of samples) {
    if (sample.selector) counts.set(sample.selector, (counts.get(sample.selector) ?? 0) + 1);
  }
  let winner: string | undefined;
  let winnerCount = 0;
  for (const [selector, count] of counts) {
    if (count > winnerCount) {
      winner = selector;
      winnerCount = count;
    }
  }
  return winner ? samples.find((sample) => sample.selector === winner) : undefined;
}

export async function attributeWorstRegions(
  originalPage: Page,
  replicaPage: Page,
  regions: Region[],
  viewport: { width: number; height: number },
  originalHeight: number,
  replicaHeight: number,
): Promise<Region[]> {
  if (!regions.length) return regions;
  const [originalSamples, replicaSamples] = await Promise.all([
    samplePage(originalPage, regions, viewport, originalHeight),
    samplePage(replicaPage, regions, viewport, replicaHeight),
  ]);
  return regions.map((region, index) => {
    const original = majority(originalSamples[index]!);
    const replica = majority(replicaSamples[index]!);
    const styleDeltas: Attribution["styleDeltas"] = {};
    if (original?.styles && replica?.styles) {
      for (const property of INSPECT_STYLE_PROPS) {
        const originalValue = original.styles[property] ?? "";
        const replicaValue = replica.styles[property] ?? "";
        if (originalValue !== replicaValue) {
          styleDeltas[property] = { original: originalValue, replica: replicaValue };
          if (Object.keys(styleDeltas).length >= 15) break;
        }
      }
    }
    return {
      ...region,
      attribution: {
        ...(original?.selector ? { originalSelector: original.selector } : {}),
        ...(replica?.selector ? { replicaSelector: replica.selector } : {}),
        sameSelector: Boolean(original?.selector && original.selector === replica?.selector),
        styleDeltas,
      },
    };
  });
}
