import type {
  AnalyzeOptions,
  AssetRef,
  ColorUsage,
  ComponentInspection,
  ComponentSummary,
  CssVariable,
  DesignPrimitives,
  ElementMotion,
  FontSummary,
  KeyframeAnimation,
  LayoutNode,
  ScrollReveal,
  TextStyleSummary,
  WaapiAnimationRecord,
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

// NOTE: each `page.evaluate` callback below is serialized and runs in the browser in
// isolation — it cannot reference module-scope helpers, so `selectorFor` is defined
// inline inside every pass.

export interface AssetSnapshot {
  assets: AssetRef[];
  inlineSvgs: Array<{ selector: string; markup: string }>;
  warnings: string[];
}

export function extractAssetsInPage(options: {
  maxAssets: number;
  maxSvgBytes: number;
  types: string[];
}): AssetSnapshot {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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
  const warnings: string[] = [];
  const assets: AssetRef[] = [];
  const inlineSvgs: AssetSnapshot["inlineSvgs"] = [];
  const seen = new Set<string>();
  const want = (type: string): boolean => options.types.length === 0 || options.types.includes(type);

  const push = (asset: AssetRef): void => {
    if (assets.length >= options.maxAssets) return;
    const key = `${asset.type}|${asset.url ?? asset.inlineSvg ?? ""}|${asset.selector}`;
    if (seen.has(key)) return;
    seen.add(key);
    assets.push(asset);
  };

  const parseSrcset = (value: string): string[] =>
    value
      .split(",")
      .map((part) => part.trim().split(/\s+/)[0])
      .filter((url): url is string => Boolean(url));

  const resolve = (raw: string): string | null => {
    try {
      return new URL(raw, document.baseURI).href;
    } catch {
      return null;
    }
  };

  if (want("image")) {
    for (const img of Array.from(document.images)) {
      const selector = selectorFor(img);
      const src = img.currentSrc || img.src;
      if (src && !src.startsWith("data:")) {
        const rect = img.getBoundingClientRect();
        const width = img.naturalWidth || Math.round(rect.width);
        const height = img.naturalHeight || Math.round(rect.height);
        push({
          type: "image",
          url: src,
          selector,
          ...(img.alt ? { alt: img.alt } : {}),
          ...(width ? { width } : {}),
          ...(height ? { height } : {}),
        });
      }
      for (const candidate of parseSrcset(img.getAttribute("srcset") ?? "")) {
        const url = resolve(candidate);
        if (url && !url.startsWith("data:")) push({ type: "image", url, selector, ...(img.alt ? { alt: img.alt } : {}) });
      }
      // Lazy-loading libraries keep the real URL in data-* attributes until the image
      // scrolls into view; anything past the scroll cap would otherwise be missed.
      for (const attribute of ["data-src", "data-lazy-src", "data-original", "data-lazy"]) {
        const raw = img.getAttribute(attribute);
        if (!raw || raw.startsWith("data:")) continue;
        const url = resolve(raw);
        if (url) push({ type: "image", url, selector, ...(img.alt ? { alt: img.alt } : {}) });
      }
      for (const attribute of ["data-srcset", "data-lazy-srcset"]) {
        for (const candidate of parseSrcset(img.getAttribute(attribute) ?? "")) {
          const url = resolve(candidate);
          if (url && !url.startsWith("data:")) push({ type: "image", url, selector, ...(img.alt ? { alt: img.alt } : {}) });
        }
      }
    }
    for (const source of Array.from(document.querySelectorAll("picture source"))) {
      const selector = selectorFor(source);
      for (const candidate of parseSrcset(source.getAttribute("srcset") ?? "")) {
        const url = resolve(candidate);
        if (url && !url.startsWith("data:")) push({ type: "image", url, selector });
      }
    }
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("[data-bg], [data-background-image]"))) {
      const raw = element.getAttribute("data-bg") ?? element.getAttribute("data-background-image");
      if (!raw || raw.startsWith("data:")) continue;
      const cleaned = raw.replace(/^url\(\s*['"]?/, "").replace(/['"]?\s*\)$/, "");
      const url = resolve(cleaned);
      if (url) push({ type: "background", url, selector: selectorFor(element) });
    }
  }

  if (want("background")) {
    const elements = Array.from(document.querySelectorAll<HTMLElement>("*")).slice(0, 4_000);
    for (const element of elements) {
      const backgroundImage = getComputedStyle(element).backgroundImage;
      if (!backgroundImage || backgroundImage === "none") continue;
      for (const match of backgroundImage.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
        const raw = match[2]?.trim();
        if (!raw || raw.startsWith("data:")) continue;
        const url = resolve(raw);
        if (url) push({ type: "background", url, selector: selectorFor(element) });
      }
    }
  }

  if (want("video")) {
    for (const video of Array.from(document.querySelectorAll<HTMLVideoElement>("video"))) {
      const selector = selectorFor(video);
      const src = video.currentSrc || video.getAttribute("src") || "";
      const resolved = src ? resolve(src) : null;
      const poster = video.getAttribute("poster");
      const posterUrl = poster ? resolve(poster) : null;
      if (resolved && !resolved.startsWith("data:")) {
        push({ type: "video", url: resolved, selector, ...(posterUrl ? { poster: posterUrl } : {}) });
      }
      for (const source of Array.from(video.querySelectorAll("source"))) {
        const url = resolve(source.getAttribute("src") ?? "");
        if (url && !url.startsWith("data:")) push({ type: "video", url, selector });
      }
    }
  }

  if (want("svg")) {
    for (const svg of Array.from(document.querySelectorAll("svg"))) {
      if (svg.closest("svg") !== svg) continue; // top-level SVGs only
      const markup = svg.outerHTML;
      if (markup.length > options.maxSvgBytes) continue;
      inlineSvgs.push({ selector: selectorFor(svg), markup });
    }
  }

  if (want("favicon")) {
    for (const link of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]'))) {
      const url = resolve(link.getAttribute("href") ?? "");
      if (url && !url.startsWith("data:")) push({ type: "favicon", url, selector: selectorFor(link) });
    }
    const ogImage = document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content;
    if (ogImage) {
      const url = resolve(ogImage);
      if (url) push({ type: "favicon", url, selector: 'meta[property="og:image"]' });
    }
  }

  if (want("font")) {
    let inaccessible = 0;
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        inaccessible += 1;
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (rule.constructor.name !== "CSSFontFaceRule" && !(rule.type === 5)) continue;
        const src = (rule as CSSFontFaceRule).style?.getPropertyValue("src") ?? "";
        for (const match of src.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
          const raw = match[2]?.trim();
          if (!raw || raw.startsWith("data:")) continue;
          let url: string | null = null;
          try {
            url = new URL(raw, sheet.href ?? document.baseURI).href;
          } catch {
            url = null;
          }
          if (url) push({ type: "font", url, selector: "@font-face" });
        }
      }
    }
    if (inaccessible > 0) {
      warnings.push(`${inaccessible} cross-origin stylesheet(s) were unreadable; some @font-face URLs may be missing.`);
    }
  }

  return { assets, inlineSvgs, warnings };
}

export interface AnimationSnapshot {
  keyframes: KeyframeAnimation[];
  animatedElements: ElementMotion[];
  scrollReveals: ScrollReveal[];
  libraries: Array<{ name: string; evidence: string; selectors: string[] }>;
  warnings: string[];
}

export async function extractAnimationsInPage(options: {
  maxElements: number;
  includeScrollEffects: boolean;
  maxScrolls: number;
}): Promise<AnimationSnapshot> {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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
  const warnings: string[] = [];

  // 1. @keyframes via CSSOM (raw-CSS fallback handled in Node for cross-origin sheets).
  const keyframes: KeyframeAnimation[] = [];
  const keyframeNames = new Set<string>();
  let inaccessibleSheets = 0;
  const walk = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if (rule.constructor.name === "CSSKeyframesRule" || rule.type === 7) {
        const kf = rule as CSSKeyframesRule;
        if (keyframeNames.has(kf.name)) continue;
        keyframeNames.add(kf.name);
        const frames = Array.from(kf.cssRules).map((frame) => {
          const frameRule = frame as CSSKeyframeRule;
          const styles: Record<string, string> = {};
          for (let i = 0; i < frameRule.style.length; i += 1) {
            const property = frameRule.style[i]!;
            styles[property] = frameRule.style.getPropertyValue(property);
          }
          return { offset: frameRule.keyText, styles };
        });
        keyframes.push({ name: kf.name, frames });
      } else if ("cssRules" in rule) {
        try {
          walk((rule as CSSGroupingRule).cssRules);
        } catch {
          // Ignore inaccessible nested rules.
        }
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      inaccessibleSheets += 1;
    }
  }
  if (inaccessibleSheets > 0) {
    warnings.push(`${inaccessibleSheets} cross-origin stylesheet(s) had unreadable @keyframes; a raw-CSS fallback was attempted.`);
  }

  // 2. Per-element animation and transition longhands (non-default values only).
  const elements = Array.from(document.querySelectorAll<HTMLElement>("*")).slice(0, options.maxElements);
  const animatedElements: ElementMotion[] = [];
  const splitList = (value: string): string[] => (value ? value.split(",").map((part) => part.trim()) : []);
  for (const element of elements) {
    const style = getComputedStyle(element);
    const names = splitList(style.animationName).filter((name) => name && name !== "none");
    const transitionProps = splitList(style.transitionProperty).filter((property) => property && property !== "all" && property !== "none");
    const transitionDurations = splitList(style.transitionDuration);
    const hasTransition = transitionDurations.some((duration) => duration && duration !== "0s");
    if (!names.length && !(hasTransition && transitionProps.length)) continue;

    const durations = splitList(style.animationDuration);
    const timings = splitList(style.animationTimingFunction);
    const delays = splitList(style.animationDelay);
    const iterations = splitList(style.animationIterationCount);
    const directions = splitList(style.animationDirection);
    const fills = splitList(style.animationFillMode);
    const animations = names.map((name, index) => ({
      name,
      duration: durations[index] ?? durations[0] ?? "",
      timingFunction: timings[index] ?? timings[0] ?? "",
      delay: delays[index] ?? delays[0] ?? "",
      iterationCount: iterations[index] ?? iterations[0] ?? "",
      direction: directions[index] ?? directions[0] ?? "",
      fillMode: fills[index] ?? fills[0] ?? "",
    }));

    const tDurations = splitList(style.transitionDuration);
    const tTimings = splitList(style.transitionTimingFunction);
    const tDelays = splitList(style.transitionDelay);
    const transitions = transitionProps.map((property, index) => ({
      property,
      duration: tDurations[index] ?? tDurations[0] ?? "",
      timingFunction: tTimings[index] ?? tTimings[0] ?? "",
      delay: tDelays[index] ?? tDelays[0] ?? "",
    }));

    if (animatedElements.length < 400) {
      animatedElements.push({ selector: selectorFor(element), animations, transitions });
    }
  }

  // 3. Animation-library detection.
  const libraries: AnimationSnapshot["libraries"] = [];
  const globalWindow = window as unknown as Record<string, unknown>;
  const collectSelectors = (selector: string, limit = 8): string[] => {
    try {
      return Array.from(document.querySelectorAll(selector)).slice(0, limit).map((element) => selectorFor(element));
    } catch {
      return [];
    }
  };
  if (globalWindow.gsap || globalWindow.TweenMax || globalWindow.ScrollTrigger) {
    libraries.push({ name: "GSAP", evidence: "window.gsap / ScrollTrigger present", selectors: [] });
  }
  const framerNodes = collectSelectors("[data-framer-name], [data-framer-component-type]");
  if (framerNodes.length || globalWindow.__framer__ || document.querySelector("[data-framer-appear-id]")) {
    libraries.push({ name: "Framer Motion", evidence: "data-framer-* attributes present", selectors: framerNodes });
  }
  const aosNodes = collectSelectors("[data-aos]");
  if (aosNodes.length || globalWindow.AOS) {
    libraries.push({ name: "AOS", evidence: "data-aos attributes present", selectors: aosNodes });
  }
  const lottieNodes = collectSelectors("lottie-player, dotlottie-player, [data-animation-path]");
  if (lottieNodes.length || globalWindow.lottie || globalWindow.bodymovin) {
    libraries.push({ name: "Lottie", evidence: "lottie player elements or global present", selectors: lottieNodes });
  }
  // CSS scroll-driven animations: only flag on non-default timeline values. Note that
  // `animation-timeline` computes to "auto" by default, so it must be excluded from the
  // "any element uses it" check to avoid a false positive on every page.
  const isDefaultTimeline = (value: string): boolean => value === "" || value === "none" || value === "auto" || value === "normal";
  const timelineNodes = elements
    .filter((element) => {
      const style = getComputedStyle(element);
      return (
        !isDefaultTimeline(style.getPropertyValue("scroll-timeline-name")) ||
        !isDefaultTimeline(style.getPropertyValue("view-timeline-name")) ||
        !isDefaultTimeline(style.getPropertyValue("animation-timeline"))
      );
    })
    .slice(0, 8)
    .map((element) => selectorFor(element));
  if (timelineNodes.length) {
    libraries.push({ name: "CSS Scroll-driven animations", evidence: "scroll-timeline / view-timeline / animation-timeline in use", selectors: timelineNodes });
  }

  // 4. Scroll-reveal capture: compare initial vs. post-scroll motion styles.
  const scrollReveals: ScrollReveal[] = [];
  if (options.includeScrollEffects) {
    const revealProps = ["opacity", "transform", "clip-path", "visibility", "filter"] as const;
    const candidates = elements
      .filter((element) => {
        const style = getComputedStyle(element);
        return (
          element.hasAttribute("data-aos") ||
          element.hasAttribute("data-framer-appear-id") ||
          Number(style.opacity) < 1 ||
          (style.transform !== "none" && style.transform !== "matrix(1, 0, 0, 1, 0, 0)") ||
          style.transitionDuration !== "0s"
        );
      })
      .slice(0, 300);
    const record = (element: Element): Record<string, string> => {
      const style = getComputedStyle(element);
      const snap: Record<string, string> = {};
      for (const property of revealProps) snap[property] = style.getPropertyValue(property);
      return snap;
    };
    const initial = candidates.map((element) => ({ element, styles: record(element) }));

    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    for (let index = 0; index < options.maxScrolls; index += 1) {
      const before = window.scrollY;
      window.scrollBy(0, Math.max(300, Math.floor(window.innerHeight * 0.8)));
      await pause(140);
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      if (atBottom || window.scrollY === before) break;
    }
    await pause(200);

    for (const { element, styles } of initial) {
      const final = record(element);
      const changed = revealProps.some((property) => final[property] !== styles[property]);
      if (changed && scrollReveals.length < 200) {
        scrollReveals.push({ selector: selectorFor(element), initial: styles, final });
      }
    }
    window.scrollTo(0, 0);
    await pause(60);
  }

  return { keyframes, animatedElements, scrollReveals, libraries, warnings };
}

export function extractLayoutInPage(options: {
  rootSelector: string;
  maxDepth: number;
  maxNodes: number;
}): { root: LayoutNode | null; nodeCount: number; truncated: boolean; warnings: string[] } {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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
  const warnings: string[] = [];
  let root: Element | null;
  try {
    root = document.querySelector(options.rootSelector);
  } catch (error) {
    return { root: null, nodeCount: 0, truncated: false, warnings: [`Invalid rootSelector: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (!root) return { root: null, nodeCount: 0, truncated: false, warnings: [`No element matched rootSelector "${options.rootSelector}".`] };

  const layoutProps = [
    "display", "position", "flex-direction", "justify-content", "align-items", "flex-wrap",
    "gap", "grid-template-columns", "grid-template-rows", "width", "height", "max-width",
    "padding", "margin", "overflow", "z-index",
  ];
  const sectionType = (element: Element): string | undefined => {
    const tag = element.tagName.toLowerCase();
    const identity = `${element.id} ${element.className}`.toLowerCase();
    if (tag === "header" || /header|navbar|topbar/.test(identity)) return "header";
    if (tag === "footer" || /footer/.test(identity)) return "footer";
    if (tag === "nav") return "navigation";
    if (/\bhero\b|masthead|banner/.test(identity)) return "hero";
    if (/feature|benefit/.test(identity)) return "features";
    if (/pricing/.test(identity)) return "pricing";
    if (/testimonial|review/.test(identity)) return "testimonials";
    if (/\bcta\b|call-to-action/.test(identity)) return "cta";
    if (tag === "section" || tag === "main" || tag === "article") return "section";
    return undefined;
  };

  let nodeCount = 0;
  let truncated = false;
  const isVisible = (element: Element): boolean => {
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
  };

  const build = (element: Element, depth: number): LayoutNode | null => {
    if (nodeCount >= options.maxNodes) {
      truncated = true;
      return null;
    }
    nodeCount += 1;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const styles: Record<string, string> = {};
    for (const property of layoutProps) {
      const value = style.getPropertyValue(property);
      if (value && value !== "none" && value !== "normal" && value !== "auto" && value !== "0px") styles[property] = value;
    }
    const classes = [...element.classList].slice(0, 6);
    const role = element.getAttribute("role") ?? undefined;
    const section = sectionType(element);
    const ownText = [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent?.trim() ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .slice(0, 120);

    const node: LayoutNode = {
      tag: element.tagName.toLowerCase(),
      ...(element.id ? { id: element.id } : {}),
      ...(classes.length ? { classes } : {}),
      ...(role ? { role } : {}),
      ...(section ? { section } : {}),
      ...(ownText ? { text: ownText } : {}),
      bounds: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      styles,
    };

    if (depth < options.maxDepth) {
      const children: LayoutNode[] = [];
      for (const child of Array.from(element.children)) {
        if (!isVisible(child)) continue;
        const built = build(child, depth + 1);
        if (built) children.push(built);
      }
      // Collapse single passthrough wrappers that add no layout information.
      if (children.length === 1 && Object.keys(styles).length <= 1 && !section && !ownText) {
        return children[0]!;
      }
      if (children.length) node.children = children;
    }
    return node;
  };

  const built = build(root, 0);
  return { root: built, nodeCount, truncated, warnings };
}

export interface InteractionTrigger {
  selector: string;
  text: string;
  action: "click" | "hover";
  reason: string;
}

export function findInteractionTriggersInPage(input: { maxTriggers: number }): InteractionTrigger[] {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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
  const isVisible = (element: Element): boolean => {
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
  };

  const triggers: InteractionTrigger[] = [];
  const seen = new Set<Element>();
  const add = (element: Element | null, action: "click" | "hover", reason: string): void => {
    if (!element || seen.has(element) || !isVisible(element)) return;
    // Plain links navigate away instead of revealing UI — skip them unless they are
    // marked as toggles.
    if (action === "click" && element.tagName === "A") {
      const href = element.getAttribute("href") ?? "";
      const isToggle =
        element.hasAttribute("aria-expanded") ||
        element.hasAttribute("aria-haspopup") ||
        element.hasAttribute("data-bs-toggle") ||
        element.hasAttribute("data-toggle");
      if (href && href !== "#" && !href.startsWith("#") && !href.startsWith("javascript:") && !isToggle) return;
    }
    seen.add(element);
    const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60) || (element.getAttribute("aria-label") ?? "").slice(0, 60);
    triggers.push({ selector: selectorFor(element), text, action, reason });
  };
  const query = (selector: string): Element[] => {
    try {
      return Array.from(document.querySelectorAll(selector));
    } catch {
      return [];
    }
  };

  for (const element of query('.navbar-toggler, [class*="hamburger"], [class*="burger"], [class*="menu-toggle"], [class*="nav-toggle"], button[aria-label*="menu" i], button[aria-label*="navigation" i]')) {
    add(element, "click", "menu toggle");
  }
  for (const element of query('button[aria-expanded="false"], a[aria-expanded="false"], [role="button"][aria-expanded="false"]')) {
    add(element, "click", "collapsed aria-expanded toggle");
  }
  for (const element of query("[data-bs-toggle], [data-toggle]")) {
    const kind = element.getAttribute("data-bs-toggle") ?? element.getAttribute("data-toggle") ?? "";
    if (["tooltip", "popover"].includes(kind)) continue;
    add(element, "click", `data-toggle: ${kind}`);
  }
  for (const element of query('[aria-haspopup="true"], [aria-haspopup="menu"], [aria-haspopup="dialog"], [aria-haspopup="listbox"]')) {
    add(element, "click", "aria-haspopup");
  }
  // Nav items whose submenu exists but is hidden are usually hover-driven dropdowns.
  for (const item of query("nav li, header li, [role='menubar'] > *")) {
    const submenu = item.querySelector("ul, [class*='dropdown'], [class*='submenu'], [class*='mega']");
    if (submenu && !isVisible(submenu)) add(item.querySelector("a, button") ?? item, "hover", "nav item with hidden submenu");
  }
  for (const element of query("details:not([open]) > summary")) add(element, "click", "closed <details>");
  for (const element of query('[role="tab"][aria-selected="false"]')) add(element, "click", "inactive tab");

  return triggers.slice(0, input.maxTriggers);
}

export function markVisibilityBaselineInPage(): number {
  const isVisible = (element: Element): boolean => {
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
  };
  let count = 0;
  for (const element of Array.from(document.querySelectorAll("*"))) {
    (element as HTMLElement & { __picassoSeen?: boolean }).__picassoSeen = isVisible(element);
    count += 1;
  }
  return count;
}

export interface RevealedElement {
  selector: string;
  tag: string;
  role?: string;
  classes: string[];
  bounds: { x: number; y: number; width: number; height: number };
  position: string;
  zIndex: string;
  backgroundColor: string;
  text: string;
  htmlSample: string;
}

export function collectRevealedInPage(input: { maxRevealed: number; maxHtmlBytes: number }): RevealedElement[] {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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
  const isVisible = (element: Element): boolean => {
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
  };

  // Newly-created nodes have no baseline flag (undefined) — they count as revealed too.
  const candidates = Array.from(document.querySelectorAll("*")).filter((element) => {
    const flagged = (element as HTMLElement & { __picassoSeen?: boolean }).__picassoSeen;
    if (flagged === true) return false;
    if (!isVisible(element)) return false;
    const rect = element.getBoundingClientRect();
    return rect.width * rect.height >= 100;
  });
  const candidateSet = new Set(candidates);
  const roots = candidates.filter((element) => {
    let parent = element.parentElement;
    while (parent) {
      if (candidateSet.has(parent)) return false;
      parent = parent.parentElement;
    }
    return true;
  });

  return roots.slice(0, input.maxRevealed).map((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const role = element.getAttribute("role") ?? undefined;
    return {
      selector: selectorFor(element),
      tag: element.tagName.toLowerCase(),
      ...(role ? { role } : {}),
      classes: [...element.classList].slice(0, 6),
      bounds: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      position: style.position,
      zIndex: style.zIndex,
      backgroundColor: style.backgroundColor,
      text: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 300),
      htmlSample: element.outerHTML.slice(0, input.maxHtmlBytes),
    };
  });
}

export function extractMediaQueriesInPage(): {
  queries: Array<{ condition: string; ruleCount: number; sampleSelectors: string[] }>;
  inaccessibleSheets: number;
} {
  const byCondition = new Map<string, { condition: string; ruleCount: number; sampleSelectors: string[] }>();
  let inaccessibleSheets = 0;

  const countRules = (rules: CSSRuleList, entry: { ruleCount: number; sampleSelectors: string[] }): void => {
    for (const rule of Array.from(rules)) {
      if (rule.constructor.name === "CSSStyleRule") {
        entry.ruleCount += 1;
        if (entry.sampleSelectors.length < 5) entry.sampleSelectors.push((rule as CSSStyleRule).selectorText.slice(0, 120));
      } else if ("cssRules" in rule) {
        try {
          countRules((rule as CSSGroupingRule).cssRules, entry);
        } catch {
          // Ignore inaccessible nested rules.
        }
      }
    }
  };

  const visit = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if (rule.constructor.name === "CSSMediaRule") {
        const media = rule as CSSMediaRule;
        const condition = media.conditionText.replace(/\s+/g, " ").trim();
        const entry = byCondition.get(condition) ?? { condition, ruleCount: 0, sampleSelectors: [] };
        try {
          countRules(media.cssRules, entry);
        } catch {
          // Ignore inaccessible nested rules.
        }
        byCondition.set(condition, entry);
      } else if ("cssRules" in rule) {
        try {
          visit((rule as CSSGroupingRule).cssRules);
        } catch {
          // Ignore inaccessible nested rules.
        }
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      visit(sheet.cssRules);
    } catch {
      inaccessibleSheets += 1;
    }
  }

  return { queries: [...byCondition.values()], inaccessibleSheets };
}

export interface SectionSnapshot {
  found: boolean;
  html: string;
  css: string;
  assetRefs: AssetRef[];
  customProperties: Record<string, string>;
  warnings: string[];
}

export function collectSectionInPage(input: { selector: string }): SectionSnapshot {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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
  const warnings: string[] = [];
  let target: Element | null;
  try {
    target = document.querySelector(input.selector);
  } catch (error) {
    return { found: false, html: "", css: "", assetRefs: [], customProperties: {}, warnings: [`Invalid selector: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (!target) return { found: false, html: "", css: "", assetRefs: [], customProperties: {}, warnings: [`No element matched "${input.selector}".`] };

  const subtree = [target, ...Array.from(target.querySelectorAll("*"))];
  const resolveUrl = (raw: string): string | null => {
    try {
      return new URL(raw, document.baseURI).href;
    } catch {
      return null;
    }
  };
  const absolutizeSrcset = (value: string): string =>
    value
      .split(",")
      .map((part) => {
        const [url, ...descriptor] = part.trim().split(/\s+/);
        if (!url) return "";
        const absolute = url.startsWith("data:") ? url : resolveUrl(url) ?? url;
        return [absolute, ...descriptor].join(" ");
      })
      .filter(Boolean)
      .join(", ");

  // Cleaned HTML: drop scripts and event-handler / framework-runtime attributes.
  const clone = target.cloneNode(true) as Element;
  for (const script of Array.from(clone.querySelectorAll("script, noscript"))) script.remove();
  const stripAttrs = (element: Element): void => {
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
    }
    for (const child of Array.from(element.children)) stripAttrs(child);
  };
  stripAttrs(clone);

  // Absolutize media URLs in the clone so the standalone snippet doesn't depend on the
  // original page's base URL — and so asset-URL rewriting (which matches absolute URLs)
  // also catches src/srcset attributes that were relative in the source markup.
  const pairAbsolutize = (cloneSel: string, liveList: Element[], apply: (cloneEl: Element, liveEl: Element) => void): void => {
    const cloneList = Array.from(clone.querySelectorAll(cloneSel));
    if (clone.matches(cloneSel)) cloneList.unshift(clone);
    for (let index = 0; index < cloneList.length && index < liveList.length; index += 1) {
      apply(cloneList[index]!, liveList[index]!);
    }
  };
  const liveMatching = (selector: string): Element[] => subtree.filter((element) => element.matches(selector));
  pairAbsolutize("img", liveMatching("img"), (cloneEl, liveEl) => {
    const live = liveEl as HTMLImageElement;
    const src = live.currentSrc || live.src;
    if (src && !src.startsWith("data:")) cloneEl.setAttribute("src", src);
    const srcset = cloneEl.getAttribute("srcset");
    if (srcset) cloneEl.setAttribute("srcset", absolutizeSrcset(srcset));
  });
  pairAbsolutize("source", liveMatching("source"), (cloneEl) => {
    const srcset = cloneEl.getAttribute("srcset");
    if (srcset) cloneEl.setAttribute("srcset", absolutizeSrcset(srcset));
    const src = cloneEl.getAttribute("src");
    if (src && !src.startsWith("data:")) {
      const absolute = resolveUrl(src);
      if (absolute) cloneEl.setAttribute("src", absolute);
    }
  });
  pairAbsolutize("video", liveMatching("video"), (cloneEl) => {
    for (const attribute of ["src", "poster"]) {
      const value = cloneEl.getAttribute(attribute);
      if (value && !value.startsWith("data:")) {
        const absolute = resolveUrl(value);
        if (absolute) cloneEl.setAttribute(attribute, absolute);
      }
    }
  });
  const html = clone.outerHTML.slice(0, 200_000);

  // Scoped CSS: keep rules whose selector matches any element in the subtree, plus
  // the @keyframes / @font-face they depend on.
  const cssParts: string[] = [];
  const keyframeNames = new Set<string>();
  const usedAnimationNames = new Set<string>();
  let inaccessible = 0;
  const matchesSubtree = (selectorText: string): boolean => {
    for (const single of selectorText.split(",")) {
      const cleaned = single.replace(/::?[a-z-]+(\([^)]*\))?/gi, "").trim();
      if (!cleaned) continue;
      try {
        if (subtree.some((element) => element.matches(cleaned))) return true;
      } catch {
        // Unsupported selector for matches(); ignore.
      }
    }
    return false;
  };
  const visit = (rules: CSSRuleList, out: string[]): void => {
    for (const rule of Array.from(rules)) {
      const name = rule.constructor.name;
      if (name === "CSSStyleRule") {
        const styleRule = rule as CSSStyleRule;
        if (matchesSubtree(styleRule.selectorText)) {
          out.push(styleRule.cssText);
          const animation = styleRule.style.animationName || styleRule.style.getPropertyValue("animation-name");
          for (const part of animation.split(",")) {
            const trimmed = part.trim();
            if (trimmed && trimmed !== "none") usedAnimationNames.add(trimmed);
          }
        }
      } else if (name === "CSSKeyframesRule") {
        keyframeNames.add((rule as CSSKeyframesRule).name);
      } else if (name === "CSSFontFaceRule") {
        out.push(rule.cssText);
      } else if (name === "CSSMediaRule" || name === "CSSSupportsRule") {
        // Keep the conditional wrapper: flattening these rules would apply
        // mobile-only or feature-gated styles unconditionally in the clone.
        const inner: string[] = [];
        try {
          visit((rule as CSSGroupingRule).cssRules, inner);
        } catch {
          inaccessible += 1;
        }
        if (inner.length) {
          const atKeyword = name === "CSSMediaRule" ? "@media" : "@supports";
          const condition = (rule as CSSMediaRule | CSSSupportsRule).conditionText;
          out.push(`${atKeyword} ${condition} {\n${inner.join("\n")}\n}`);
        }
      } else if ("cssRules" in rule) {
        try {
          visit((rule as CSSGroupingRule).cssRules, out);
        } catch {
          inaccessible += 1;
        }
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      visit(sheet.cssRules, cssParts);
    } catch {
      inaccessible += 1;
    }
  }
  // Append referenced @keyframes.
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (rule.constructor.name === "CSSKeyframesRule" && usedAnimationNames.has((rule as CSSKeyframesRule).name)) {
        cssParts.push(rule.cssText);
      }
    }
  }
  if (inaccessible > 0) warnings.push(`${inaccessible} cross-origin stylesheet(s) could not be included in the scoped CSS.`);

  // Asset references within the subtree (images, backgrounds, inline SVG).
  const assetRefs: AssetRef[] = [];
  const seen = new Set<string>();
  const pushRef = (ref: AssetRef): void => {
    const key = `${ref.type}|${ref.url ?? ""}|${ref.selector}`;
    if (seen.has(key)) return;
    seen.add(key);
    assetRefs.push(ref);
  };
  const resolve = (raw: string): string | null => {
    try {
      return new URL(raw, document.baseURI).href;
    } catch {
      return null;
    }
  };
  for (const element of subtree) {
    if (element instanceof HTMLImageElement) {
      const src = element.currentSrc || element.src;
      if (src && !src.startsWith("data:")) pushRef({ type: "image", url: src, selector: selectorFor(element), ...(element.alt ? { alt: element.alt } : {}) });
      for (const part of (element.getAttribute("srcset") ?? "").split(",")) {
        const candidate = part.trim().split(/\s+/)[0];
        if (!candidate || candidate.startsWith("data:")) continue;
        const url = resolve(candidate);
        if (url) pushRef({ type: "image", url, selector: selectorFor(element), ...(element.alt ? { alt: element.alt } : {}) });
      }
    }
    if (element.tagName === "SOURCE") {
      for (const part of (element.getAttribute("srcset") ?? "").split(",")) {
        const candidate = part.trim().split(/\s+/)[0];
        if (!candidate || candidate.startsWith("data:")) continue;
        const url = resolve(candidate);
        if (url) pushRef({ type: "image", url, selector: selectorFor(element) });
      }
    }
    const background = getComputedStyle(element).backgroundImage;
    if (background && background !== "none") {
      for (const match of background.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
        const raw = match[2]?.trim();
        if (raw && !raw.startsWith("data:")) {
          const url = resolve(raw);
          if (url) pushRef({ type: "background", url, selector: selectorFor(element) });
        }
      }
    }
  }

  // Custom properties visible on this page, so the caller can re-declare the ones the
  // scoped CSS references (`:root` rules never match a subtree element).
  const customProperties: Record<string, string> = {};
  const recordCustomProps = (style: CSSStyleDeclaration): void => {
    for (const property of style) {
      if (!property.startsWith("--")) continue;
      const value = style.getPropertyValue(property).trim();
      if (value && !(property in customProperties)) customProperties[property] = value;
    }
  };
  const visitForProps = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if ("style" in rule && rule.style instanceof CSSStyleDeclaration) recordCustomProps(rule.style);
      if ("cssRules" in rule) {
        try {
          visitForProps((rule as CSSGroupingRule).cssRules);
        } catch {
          // Ignore inaccessible nested rules.
        }
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      visitForProps(sheet.cssRules);
    } catch {
      // Cross-origin; the computed-style fallback below still applies.
    }
  }
  recordCustomProps(getComputedStyle(document.documentElement));

  return { found: true, html, css: cssParts.join("\n\n"), assetRefs, customProperties, warnings };
}

export interface WaapiInventory {
  animations: WaapiAnimationRecord[];
  total: number;
  unreadableKeyframes: number;
}

export function enumerateAnimationsInPage(input: { maxAnimations: number }): WaapiInventory {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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

  // Infinity and non-number CSSNumericValue survive evaluate() transport but turn into
  // null under JSON.stringify, so everything non-finite becomes a string right here.
  const toMs = (value: number | CSSNumberish | null): number | null =>
    typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;

  const all = document.getAnimations();
  const animations: WaapiAnimationRecord[] = [];
  let unreadableKeyframes = 0;

  for (const animation of all.slice(0, input.maxAnimations)) {
    const effect = animation.effect;
    let selector = "(detached)";
    let pseudoElement: string | undefined;
    if (effect instanceof KeyframeEffect) {
      if (effect.target) selector = selectorFor(effect.target);
      if (effect.pseudoElement) pseudoElement = effect.pseudoElement;
    }

    const ctor = animation.constructor?.name ?? "";
    const type: WaapiAnimationRecord["type"] =
      ctor === "CSSAnimation" ? "css-animation" : ctor === "CSSTransition" ? "css-transition" : "waapi";
    const named = animation as Animation & { animationName?: string; transitionProperty?: string };
    const name =
      type === "css-animation" ? named.animationName : type === "css-transition" ? named.transitionProperty : animation.id || undefined;

    let keyframes: WaapiAnimationRecord["keyframes"] = [];
    if (effect instanceof KeyframeEffect) {
      try {
        keyframes = effect.getKeyframes().map((frame) => {
          const clean: Record<string, string | number | null> = {};
          for (const [property, value] of Object.entries(frame)) {
            if (value == null) clean[property] = null;
            else if (typeof value === "number") clean[property] = Number.isFinite(value) ? value : String(value);
            else clean[property] = String(value);
          }
          return clean;
        });
      } catch {
        // getKeyframes() throws SecurityError for CSS animations from cross-origin sheets.
        unreadableKeyframes += 1;
      }
    }

    let timing: WaapiAnimationRecord["timing"] = {
      delay: 0,
      endDelay: 0,
      duration: "auto",
      easing: "linear",
      iterations: 1,
      direction: "normal",
      fill: "auto",
    };
    if (effect) {
      try {
        const raw = effect.getTiming();
        timing = {
          delay: typeof raw.delay === "number" && Number.isFinite(raw.delay) ? raw.delay : 0,
          endDelay: typeof raw.endDelay === "number" && Number.isFinite(raw.endDelay) ? raw.endDelay : 0,
          duration:
            typeof raw.duration === "number" && Number.isFinite(raw.duration) ? raw.duration : String(raw.duration ?? "auto"),
          easing: raw.easing ?? "linear",
          iterations:
            typeof raw.iterations === "number" && Number.isFinite(raw.iterations) ? raw.iterations : "infinite",
          direction: raw.direction ?? "normal",
          fill: raw.fill ?? "auto",
        };
      } catch {
        // Keep the defaults; the animation is still reported.
      }
    }

    const timelineCtor = animation.timeline?.constructor?.name ?? "";
    const timeline: WaapiAnimationRecord["timeline"] = !animation.timeline
      ? "none"
      : timelineCtor === "DocumentTimeline"
        ? "document"
        : timelineCtor === "ScrollTimeline"
          ? "scroll"
          : timelineCtor === "ViewTimeline"
            ? "view"
            : "unknown";

    animations.push({
      selector,
      type,
      ...(name ? { name } : {}),
      playState: animation.playState,
      timeline,
      keyframes,
      timing,
      startTime: toMs(animation.startTime),
      currentTime: toMs(animation.currentTime),
      ...(pseudoElement ? { pseudoElement } : {}),
    });
  }

  return { animations, total: all.length, unreadableKeyframes };
}

export function pickMotionTargetsInPage(input: { extraSelectors: string[]; maxTracked: number }): string[] {
  const selectorFor = (element: Element): string => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 5) {
      const cur: Element = current;
      let part = cur.tagName.toLowerCase();
      const classes = [...cur.classList].filter((name) => name.length <= 48 && !/[{}[\]]/.test(name)).slice(0, 2);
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

  const seen = new Set<Element>();
  const ordered: Element[] = [];
  const add = (element: Element | null): void => {
    if (!element || seen.has(element)) return;
    seen.add(element);
    ordered.push(element);
  };

  // Priority order: live WAAPI targets, caller-requested selectors, library-marked
  // elements, then anything with CSS animation/transition styles as filler.
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (effect instanceof KeyframeEffect && effect.target) add(effect.target);
  }
  for (const selector of input.extraSelectors) {
    try {
      for (const element of Array.from(document.querySelectorAll(selector)).slice(0, 5)) add(element);
    } catch {
      // Invalid selector from the caller; skip it.
    }
  }
  for (const element of Array.from(document.querySelectorAll("[data-aos], [data-framer-appear-id]"))) add(element);
  // JS tickers (GSAP and friends) drive elements via inline styles, never via CSS
  // animations or the WAAPI registry — an inline transform/opacity or a will-change
  // hint is the only static evidence they leave.
  for (const element of Array.from(document.querySelectorAll<HTMLElement>("*")).slice(0, 2_000)) {
    if (ordered.length >= input.maxTracked * 2) break;
    const inline = element.getAttribute("style") ?? "";
    if (/(?:transform|translate|opacity|scale|rotate)\s*:/.test(inline)) {
      add(element);
      continue;
    }
    const willChange = getComputedStyle(element).willChange;
    if (willChange !== "auto" && /transform|opacity|translate|scale|filter/.test(willChange)) add(element);
  }
  if (ordered.length < input.maxTracked) {
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("*")).slice(0, 2_000)) {
      if (ordered.length >= input.maxTracked) break;
      const style = getComputedStyle(element);
      const hasAnimation = style.animationName !== "" && style.animationName !== "none";
      const hasTransition = style.transitionDuration.split(",").some((duration) => duration.trim() !== "0s");
      if (hasAnimation || hasTransition) add(element);
    }
  }

  const selectors: string[] = [];
  const taken = new Set<string>();
  for (const element of ordered) {
    const selector = selectorFor(element);
    if (taken.has(selector)) continue;
    taken.add(selector);
    selectors.push(selector);
    if (selectors.length >= input.maxTracked) break;
  }
  return selectors;
}

export interface TrackedStyleSample {
  scrollY: number;
  samples: Array<{ selector: string; styles: Record<string, string> | null }>;
}

export function sampleTrackedStylesInPage(input: { selectors: string[] }): TrackedStyleSample {
  const properties = ["transform", "opacity", "filter", "clip-path", "translate", "scale", "rotate", "visibility"];
  const samples = input.selectors.map((selector) => {
    let element: Element | null = null;
    try {
      element = document.querySelector(selector);
    } catch {
      element = null;
    }
    if (!element) return { selector, styles: null };
    const style = getComputedStyle(element);
    const styles: Record<string, string> = {};
    for (const property of properties) styles[property] = style.getPropertyValue(property);
    return { selector, styles };
  });
  return { scrollY: Math.round(window.scrollY), samples };
}

export function collectLinksInPage(input: { maxLinks: number }): Array<{ href: string; text: string }> {
  const links: Array<{ href: string; text: string }> = [];
  const seen = new Set<string>();
  for (const anchor of Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    // anchor.href is the browser-resolved absolute URL, unlike the raw attribute.
    const href = anchor.href;
    if (!href || (!href.startsWith("http://") && !href.startsWith("https://"))) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    links.push({ href, text: (anchor.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80) });
    if (links.length >= input.maxLinks) break;
  }
  return links;
}
