import type { CssVariable } from "./types.js";

export function classifyCssVariable(name: string, value: string): CssVariable["kind"] {
  const sample = `${name} ${value}`.toLowerCase();
  if (/color|foreground|background|\bbg\b|surface|accent|primary|secondary|muted|border/.test(sample)) {
    return "color";
  }
  if (/font|type|text|line-height|leading|tracking|letter-spacing/.test(sample)) {
    return "typography";
  }
  if (/radius|rounded|corner/.test(sample)) return "radius";
  if (/shadow|elevation/.test(sample)) return "shadow";
  if (/space|spacing|gap|margin|padding|inset/.test(sample)) return "spacing";
  return "other";
}

export function extractCssVariables(cssTexts: string[]): CssVariable[] {
  const variables = new Map<string, CssVariable>();

  for (const cssText of cssTexts) {
    const withoutComments = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
    const declaration = /(--[\w-]+)\s*:\s*([^;{}]+)/g;
    for (const match of withoutComments.matchAll(declaration)) {
      const name = match[1]?.trim();
      const value = match[2]?.trim();
      if (!name || !value || variables.has(name)) continue;
      variables.set(name, {
        name,
        value,
        kind: classifyCssVariable(name, value),
      });
    }
  }

  return [...variables.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function mergeCssVariables(
  inPage: CssVariable[],
  external: CssVariable[],
): CssVariable[] {
  const merged = new Map<string, CssVariable>();
  for (const variable of [...inPage, ...external]) {
    if (!merged.has(variable.name)) merged.set(variable.name, variable);
  }
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
}
