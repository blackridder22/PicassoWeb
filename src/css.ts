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

export interface ParsedKeyframes {
  name: string;
  frames: Array<{ offset: string; styles: Record<string, string> }>;
}

function parseDeclarations(block: string): Record<string, string> {
  const styles: Record<string, string> = {};
  for (const part of block.split(";")) {
    const index = part.indexOf(":");
    if (index === -1) continue;
    const property = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (property && value) styles[property] = value;
  }
  return styles;
}

/**
 * Regex-parse `@keyframes` blocks from raw stylesheet text. Used as a fallback for
 * cross-origin sheets whose `cssRules` are unreadable through the CSSOM.
 */
export function extractKeyframes(cssTexts: string[]): ParsedKeyframes[] {
  const byName = new Map<string, ParsedKeyframes>();
  const rule = /@(?:-webkit-)?keyframes\s+([\w-]+)\s*\{/gi;

  for (const cssText of cssTexts) {
    const css = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
    let match: RegExpExecArray | null;
    while ((match = rule.exec(css))) {
      const name = match[1]!;
      // Walk from the opening brace to its matching close, tracking nesting depth.
      let depth = 1;
      let index = rule.lastIndex;
      const start = index;
      while (index < css.length && depth > 0) {
        const char = css[index];
        if (char === "{") depth += 1;
        else if (char === "}") depth -= 1;
        index += 1;
      }
      const body = css.slice(start, index - 1);
      const frames: ParsedKeyframes["frames"] = [];
      const frameRule = /([^{}]+)\{([^{}]*)\}/g;
      let frameMatch: RegExpExecArray | null;
      while ((frameMatch = frameRule.exec(body))) {
        const offset = frameMatch[1]!.trim();
        const styles = parseDeclarations(frameMatch[2]!);
        if (offset && Object.keys(styles).length) frames.push({ offset, styles });
      }
      if (frames.length && !byName.has(name)) byName.set(name, { name, frames });
      rule.lastIndex = index;
    }
  }

  return [...byName.values()];
}

/**
 * Regex-parse `@font-face` `src` URLs from raw stylesheet text. Relative URLs are
 * resolved against `baseUrl` when supplied.
 */
export function extractFontFaceUrls(cssTexts: string[], baseUrl?: string): string[] {
  const urls = new Set<string>();
  const faceRule = /@font-face\s*\{([^{}]*)\}/gi;
  const urlRef = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;

  for (const cssText of cssTexts) {
    const css = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
    let faceMatch: RegExpExecArray | null;
    while ((faceMatch = faceRule.exec(css))) {
      const block = faceMatch[1]!;
      let urlMatch: RegExpExecArray | null;
      while ((urlMatch = urlRef.exec(block))) {
        const raw = urlMatch[2]!.trim();
        if (!raw || raw.startsWith("data:")) continue;
        try {
          urls.add(baseUrl ? new URL(raw, baseUrl).href : new URL(raw).href);
        } catch {
          // Unresolvable relative URL without a base; skip.
        }
      }
    }
  }

  return [...urls];
}

/**
 * Build a `:root { ... }` block declaring every custom property the given CSS
 * references via `var()`, following references inside variable values transitively.
 * Returns an empty string when nothing is referenced. Used by clone_section: scoped
 * subtree rules never match `:root`, so the variables they rely on must be re-declared.
 */
export function buildRootVariableBlock(css: string, customProperties: Record<string, string>): string {
  const varRef = /var\(\s*(--[\w-]+)/g;
  const needed = new Set<string>();
  const queue = [...css.matchAll(varRef)].map((match) => match[1]!);
  while (queue.length) {
    const name = queue.pop()!;
    if (needed.has(name)) continue;
    const value = customProperties[name];
    if (value === undefined) continue;
    needed.add(name);
    for (const match of value.matchAll(varRef)) queue.push(match[1]!);
  }
  if (!needed.size) return "";
  const declarations = [...needed].sort().map((name) => `  ${name}: ${customProperties[name]};`);
  return `:root {\n${declarations.join("\n")}\n}`;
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
