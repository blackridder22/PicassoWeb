import type {
  AnalyzeOptions,
  ColorUsage,
  ComponentInspection,
  ComponentSummary,
  CssVariable,
  DesignPrimitives,
  FontSummary,
  TextStyleSummary,
} from "./types.js";

export interface PageDesignSnapshot {
  title: string;
  description: string;
  language: string;
  analyzedElements: number;
  totalElements: number;
  truncated: boolean;
  colors: ColorUsage[];
  typography: {
    fonts: FontSummary[];
    textStyles: TextStyleSummary[];
  };
  components: ComponentSummary[];
  tokens: CssVariable[];
  primitives: DesignPrimitives;
  warnings: string[];
}

export function extractSiteInPage(options: AnalyzeOptions): PageDesignSnapshot {
  const warnings: string[] = [];
  const allElements = Array.from(document.querySelectorAll<HTMLElement>("*"));

  const isVisible = (element: Element): boolean => {
    const style = getComputedStyle(element);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.opacity !== "0" &&
      element.getClientRects().length > 0
    );
  };

  const eligible = options.includeHidden ? allElements : allElements.filter(isVisible);
  const elements = eligible.slice(0, options.maxElements);

  const safeEscape = (value: string): string => {
    return CSS.escape(value);
  };

  const selectorFor = (element: Element): string => {
    if (element.id) return `#${safeEscape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 4) {
      let part = current.tagName.toLowerCase();
      const usefulClasses = [...current.classList]
        .filter((name) => name.length <= 48 && !/[{}\[\]]/.test(name))
        .slice(0, 2);
      if (usefulClasses.length) {
        part += usefulClasses.map((name) => `.${safeEscape(name)}`).join("");
      } else if (current.parentElement) {
        const siblings = [...current.parentElement.children].filter(
          (sibling) => sibling.tagName === current?.tagName,
        );
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      parts.unshift(part);
      current = current.parentElement;
    }
    return parts.join(" > ");
  };

  const colorProbe = document.createElement("span");
  colorProbe.setAttribute("aria-hidden", "true");
  colorProbe.style.cssText =
    "position:fixed;left:-10000px;top:-10000px;visibility:hidden;pointer-events:none";
  (document.body ?? document.documentElement).appendChild(colorProbe);

  const byteToHex = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0").toUpperCase();

  const normalizeColor = (input: string): string | null => {
    const value = input.trim();
    if (!value || value === "none" || value === "transparent" || value === "currentcolor") return null;
    colorProbe.style.color = "";
    colorProbe.style.color = value;
    if (!colorProbe.style.color) return null;
    const computed = getComputedStyle(colorProbe).color;
    const match = computed.match(
      /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i,
    );
    if (!match) return computed;
    const red = Number(match[1]);
    const green = Number(match[2]);
    const blue = Number(match[3]);
    const alphaRaw = match[4];
    const alpha = alphaRaw
      ? alphaRaw.endsWith("%")
        ? Number.parseFloat(alphaRaw) / 100
        : Number.parseFloat(alphaRaw)
      : 1;
    if (alpha <= 0) return null;
    const hex = `#${byteToHex(red)}${byteToHex(green)}${byteToHex(blue)}`;
    return alpha >= 0.999 ? hex : `${hex}${byteToHex(alpha * 255)}`;
  };

  type MutableColor = ColorUsage & { exampleSet: Set<string>; variableSet: Set<string> };
  const colorMap = new Map<string, MutableColor>();
  const addColor = (
    value: string,
    usage: keyof ColorUsage["usages"],
    selector?: string,
    variable?: string,
  ): void => {
    const color = normalizeColor(value);
    if (!color) return;
    const current = colorMap.get(color) ?? {
      color,
      count: 0,
      usages: {},
      examples: [],
      variables: [],
      exampleSet: new Set<string>(),
      variableSet: new Set<string>(),
    };
    current.count += 1;
    current.usages[usage] = (current.usages[usage] ?? 0) + 1;
    if (selector && current.exampleSet.size < 3) current.exampleSet.add(selector);
    if (variable) current.variableSet.add(variable);
    colorMap.set(color, current);
  };

  const colorProperties: Array<[string, keyof ColorUsage["usages"]]> = [
    ["color", "text"],
    ["background-color", "background"],
    ["border-top-color", "border"],
    ["border-right-color", "border"],
    ["border-bottom-color", "border"],
    ["border-left-color", "border"],
    ["outline-color", "border"],
    ["text-decoration-color", "decoration"],
    ["fill", "fill"],
    ["stroke", "stroke"],
  ];

  const fontMap = new Map<
    string,
    { family: string; count: number; weights: Set<string>; styles: Set<string>; examples: Set<string> }
  >();
  const textStyleMap = new Map<
    string,
    Omit<TextStyleSummary, "count" | "examples"> & { count: number; examples: Set<string> }
  >();
  const radii = new Map<string, number>();
  const shadows = new Map<string, number>();
  const spacing = new Map<string, number>();
  const increment = (map: Map<string, number>, value: string): void => {
    const normalized = value.trim();
    if (!normalized || normalized === "0px" || normalized === "none" || normalized === "normal") return;
    map.set(normalized, (map.get(normalized) ?? 0) + 1);
  };

  const hasDirectText = (element: Element): boolean =>
    [...element.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && Boolean(node.textContent?.trim()),
    ) || /^(H[1-6]|P|SPAN|A|LI|BUTTON|LABEL|INPUT|TEXTAREA|OPTION|CODE|PRE)$/.test(element.tagName);

  for (const element of elements) {
    const style = getComputedStyle(element);
    const selector = selectorFor(element);
    for (const [property, usage] of colorProperties) {
      addColor(style.getPropertyValue(property), usage, selector);
    }

    increment(radii, style.borderRadius);
    increment(shadows, style.boxShadow);
    for (const property of [
      "gap",
      "row-gap",
      "column-gap",
      "padding-top",
      "padding-right",
      "padding-bottom",
      "padding-left",
      "margin-top",
      "margin-right",
      "margin-bottom",
      "margin-left",
    ]) {
      increment(spacing, style.getPropertyValue(property));
    }

    if (!hasDirectText(element)) continue;
    const family = style.fontFamily.trim();
    if (family) {
      const font = fontMap.get(family) ?? {
        family,
        count: 0,
        weights: new Set<string>(),
        styles: new Set<string>(),
        examples: new Set<string>(),
      };
      font.count += 1;
      font.weights.add(style.fontWeight);
      font.styles.add(style.fontStyle);
      if (font.examples.size < 3) font.examples.add(selector);
      fontMap.set(family, font);
    }

    const textStyle = {
      fontFamily: family,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      fontStyle: style.fontStyle,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      textTransform: style.textTransform,
    };
    const key = JSON.stringify(textStyle);
    const current = textStyleMap.get(key) ?? { ...textStyle, count: 0, examples: new Set<string>() };
    current.count += 1;
    if (current.examples.size < 3) current.examples.add(selector);
    textStyleMap.set(key, current);
  }

  const tokens = new Map<string, CssVariable>();
  const classifyToken = (name: string, value: string): CssVariable["kind"] => {
    const sample = `${name} ${value}`.toLowerCase();
    if (/color|foreground|background|\bbg\b|surface|accent|primary|secondary|muted|border/.test(sample)) return "color";
    if (/font|type|text|line-height|leading|tracking|letter-spacing/.test(sample)) return "typography";
    if (/radius|rounded|corner/.test(sample)) return "radius";
    if (/shadow|elevation/.test(sample)) return "shadow";
    if (/space|spacing|gap|margin|padding|inset/.test(sample)) return "spacing";
    return "other";
  };
  const recordStyleTokens = (style: CSSStyleDeclaration): void => {
    for (const property of style) {
      if (!property.startsWith("--")) continue;
      const value = style.getPropertyValue(property).trim();
      if (!value || tokens.has(property)) continue;
      const token = { name: property, value, kind: classifyToken(property, value) };
      tokens.set(property, token);
      if (token.kind === "color") addColor(`var(${property})`, "token", undefined, property);
    }
  };
  const visitRules = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      if ("style" in rule && rule.style instanceof CSSStyleDeclaration) recordStyleTokens(rule.style);
      if ("cssRules" in rule) {
        try {
          visitRules((rule as CSSGroupingRule).cssRules);
        } catch {
          // Ignore inaccessible nested rules.
        }
      }
    }
  };
  let inaccessibleStyleSheets = 0;
  for (const sheet of document.styleSheets) {
    try {
      visitRules(sheet.cssRules);
    } catch {
      inaccessibleStyleSheets += 1;
    }
  }
  recordStyleTokens(getComputedStyle(document.documentElement));
  if (inaccessibleStyleSheets > 0) {
    warnings.push(
      `${inaccessibleStyleSheets} cross-origin stylesheet(s) could only be analyzed through computed styles.`,
    );
  }

  const componentGroups = new Map<
    string,
    { type: string; count: number; variants: Set<string>; examples: ComponentSummary["examples"] }
  >();

  const componentType = (element: HTMLElement, style: CSSStyleDeclaration): string | null => {
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role")?.toLowerCase() ?? "";
    const identity = `${element.id} ${element.className}`.toLowerCase();
    if (tag === "dialog" || role === "dialog" || role === "alertdialog") return "modal";
    if (tag === "nav" || role === "navigation") return "navigation";
    if (tag === "header" || role === "banner") return "header";
    if (tag === "footer" || role === "contentinfo") return "footer";
    if (tag === "form") return "form";
    if (tag === "table" || role === "table" || role === "grid") return "table";
    if (role === "tablist" || /\btabs?\b/.test(identity)) return "tabs";
    if (tag === "details" || /accordion|disclosure/.test(identity)) return "accordion";
    if (/breadcrumb/.test(identity) || element.getAttribute("aria-label")?.toLowerCase().includes("breadcrumb")) return "breadcrumb";
    if (/pagination|pager/.test(identity)) return "pagination";
    if (/\bhero\b|masthead/.test(identity)) return "hero";
    if (/\bcard\b|\btile\b|\bpanel\b/.test(identity)) return "card";
    if (/\bbadge\b|\bchip\b|\btag\b|\bpill\b/.test(identity)) return "badge";
    if (/avatar|profile[-_ ]?(image|photo)/.test(identity)) return "avatar";
    if (tag === "button" || role === "button" || /\bbtn\b|\bbutton\b/.test(identity)) return "button";
    if (tag === "input" || tag === "textarea" || tag === "select" || role === "textbox" || role === "combobox") return "input";
    if (tag === "a" && element.hasAttribute("href")) return "link";
    if (tag === "ul" || tag === "ol" || role === "list") return "list";
    if (tag === "img" && (style.borderRadius !== "0px" || /logo/.test(identity))) return "image";
    return null;
  };

  for (const element of elements) {
    const style = getComputedStyle(element);
    const type = componentType(element, style);
    if (!type) continue;
    const classes = [...element.classList].slice(0, 8);
    const childTags = [...element.children].slice(0, 8).map((child) => child.tagName.toLowerCase());
    const variant = JSON.stringify({
      tag: element.tagName,
      role: element.getAttribute("role"),
      classes,
      childTags,
      display: style.display,
      radius: style.borderRadius,
    });
    const group = componentGroups.get(type) ?? {
      type,
      count: 0,
      variants: new Set<string>(),
      examples: [],
    };
    group.count += 1;
    group.variants.add(variant);
    if (group.examples.length < options.maxComponentExamples) {
      const rect = element.getBoundingClientRect();
      const role = element.getAttribute("role") ?? undefined;
      group.examples.push({
        selector: selectorFor(element),
        tagName: element.tagName.toLowerCase(),
        text: (element.innerText || element.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 160),
        ...(role ? { role } : {}),
        classes,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
      });
    }
    componentGroups.set(type, group);
  }

  colorProbe.remove();
  const toRankedValues = (map: Map<string, number>, limit: number) =>
    [...map.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
      .slice(0, limit);

  return {
    title: document.title,
    description: document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? "",
    language: document.documentElement.lang || navigator.language || "",
    analyzedElements: elements.length,
    totalElements: allElements.length,
    truncated: eligible.length > elements.length,
    colors: [...colorMap.values()]
      .map(({ exampleSet, variableSet, ...color }) => ({
        ...color,
        examples: [...exampleSet],
        variables: [...variableSet].sort(),
      }))
      .sort((a, b) => b.count - a.count || a.color.localeCompare(b.color)),
    typography: {
      fonts: [...fontMap.values()]
        .map((font) => ({
          family: font.family,
          count: font.count,
          weights: [...font.weights].sort(),
          styles: [...font.styles].sort(),
          examples: [...font.examples],
        }))
        .sort((a, b) => b.count - a.count),
      textStyles: [...textStyleMap.values()]
        .map((style) => ({ ...style, examples: [...style.examples] }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 60),
    },
    components: [...componentGroups.values()]
      .map((group) => ({
        type: group.type,
        count: group.count,
        variants: group.variants.size,
        examples: group.examples,
      }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    tokens: [...tokens.values()].sort((a, b) => a.name.localeCompare(b.name)),
    primitives: {
      borderRadii: toRankedValues(radii, 30),
      shadows: toRankedValues(shadows, 30),
      spacing: toRankedValues(spacing, 40),
    },
    warnings,
  };
}

export function inspectComponentInPage(input: {
  selector: string;
  maxMatches: number;
}): Omit<ComponentInspection, "metadata" | "warnings"> & { warning?: string } {
  const safeEscape = (value: string): string => {
    return CSS.escape(value);
  };
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${safeEscape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      let part = current.tagName.toLowerCase();
      const classes = [...current.classList].slice(0, 2);
      if (classes.length) part += classes.map((name) => `.${safeEscape(name)}`).join("");
      else if (current.parentElement) {
        const siblings = [...current.parentElement.children].filter((sibling) => sibling.tagName === current?.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      parts.unshift(part);
      current = current.parentElement;
    }
    return parts.join(" > ");
  };

  let matches: HTMLElement[];
  try {
    matches = Array.from(document.querySelectorAll<HTMLElement>(input.selector));
  } catch (error) {
    return {
      selector: input.selector,
      matches: 0,
      elements: [],
      warning: `Invalid CSS selector: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const styleProperties = [
    "display", "position", "z-index", "box-sizing", "overflow", "opacity",
    "width", "height", "min-width", "max-width", "min-height", "max-height",
    "margin", "padding", "gap", "align-items", "justify-content", "flex-direction",
    "grid-template-columns", "grid-template-rows", "color", "background-color",
    "background-image", "border", "border-radius", "box-shadow", "outline",
    "font-family", "font-size", "font-weight", "font-style", "line-height",
    "letter-spacing", "text-align", "text-transform", "text-decoration",
    "transform", "transition", "animation", "cursor", "fill", "stroke",
  ];
  const selectedStyles = (style: CSSStyleDeclaration): Record<string, string> =>
    Object.fromEntries(
      styleProperties
        .map((property) => [property, style.getPropertyValue(property)] as const)
        .filter(([, value]) => value && value !== "none" && value !== "normal"),
    );
  const pseudoStyles = (element: Element, pseudo: "::before" | "::after") => {
    const style = getComputedStyle(element, pseudo);
    if (!style.content || style.content === "none") return null;
    return selectedStyles(style);
  };

  return {
    selector: input.selector,
    matches: matches.length,
    elements: matches.slice(0, input.maxMatches).map((element) => {
      const rect = element.getBoundingClientRect();
      const attributes = Object.fromEntries(
        [...element.attributes].slice(0, 50).map((attribute) => [attribute.name, attribute.value.slice(0, 500)]),
      );
      const role = element.getAttribute("role") ?? undefined;
      return {
        selector: selectorFor(element),
        tagName: element.tagName.toLowerCase(),
        ...(role ? { role } : {}),
        text: (element.innerText || element.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 1_000),
        attributes,
        bounds: {
          x: Math.round(rect.x * 100) / 100,
          y: Math.round(rect.y * 100) / 100,
          width: Math.round(rect.width * 100) / 100,
          height: Math.round(rect.height * 100) / 100,
        },
        computedStyles: selectedStyles(getComputedStyle(element)),
        pseudoElements: {
          before: pseudoStyles(element, "::before"),
          after: pseudoStyles(element, "::after"),
        },
        childStructure: [...element.children].slice(0, 40).map((child) => {
          const classes = [...child.classList].slice(0, 3).join(".");
          return `${child.tagName.toLowerCase()}${classes ? `.${classes}` : ""}`;
        }),
        outerHtml: element.outerHTML.slice(0, 12_000),
      };
    }),
  };
}
