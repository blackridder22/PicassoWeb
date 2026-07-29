export interface MediaQuerySummary {
  condition: string;
  ruleCount: number;
  sampleSelectors: string[];
}

/**
 * Extract `@media` condition strings from raw stylesheet text. Fallback for
 * cross-origin sheets whose rules are unreadable through the CSSOM; only the
 * condition (not the rules inside) can be recovered reliably by regex.
 */
export function extractMediaConditionsFromCss(cssTexts: string[]): string[] {
  const conditions = new Set<string>();
  for (const cssText of cssTexts) {
    const css = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/@media\s+([^{]+)\{/g)) {
      const condition = match[1]?.trim().replace(/\s+/g, " ");
      if (condition) conditions.add(condition);
    }
  }
  return [...conditions];
}

/**
 * Derive the site's width breakpoints (in CSS px) from media-query conditions.
 * Reads min-width/max-width values, converts em/rem at 16px, and rounds
 * fractional values like Bootstrap's 991.98px up to the intended boundary.
 */
export function parseBreakpoints(conditions: string[]): number[] {
  const widths = new Set<number>();
  const widthRef = /(min-width|max-width)\s*:\s*([\d.]+)\s*(px|em|rem)/gi;
  for (const condition of conditions) {
    for (const match of condition.matchAll(widthRef)) {
      const raw = Number.parseFloat(match[2]!);
      if (!Number.isFinite(raw) || raw <= 0) continue;
      const px = match[3]!.toLowerCase() === "px" ? raw : raw * 16;
      widths.add(Math.round(px));
    }
  }
  return [...widths].sort((a, b) => a - b);
}

/** Merge in-page media summaries with regex-recovered conditions, deduping by condition. */
export function mergeMediaQueries(
  inPage: MediaQuerySummary[],
  fallbackConditions: string[],
): MediaQuerySummary[] {
  const byCondition = new Map<string, MediaQuerySummary>();
  for (const query of inPage) {
    const key = query.condition.replace(/\s+/g, " ").trim();
    const existing = byCondition.get(key);
    if (existing) {
      existing.ruleCount += query.ruleCount;
      for (const selector of query.sampleSelectors) {
        if (existing.sampleSelectors.length < 5 && !existing.sampleSelectors.includes(selector)) {
          existing.sampleSelectors.push(selector);
        }
      }
    } else {
      byCondition.set(key, { condition: key, ruleCount: query.ruleCount, sampleSelectors: query.sampleSelectors.slice(0, 5) });
    }
  }
  for (const condition of fallbackConditions) {
    const key = condition.replace(/\s+/g, " ").trim();
    if (!byCondition.has(key)) byCondition.set(key, { condition: key, ruleCount: 0, sampleSelectors: [] });
  }
  return [...byCondition.values()].sort((a, b) => b.ruleCount - a.ruleCount || a.condition.localeCompare(b.condition));
}
