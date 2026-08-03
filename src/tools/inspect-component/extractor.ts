import type { ComponentInspection } from "./types.js";

export interface InspectElementInput {
  styleProperties: readonly string[];
}

/** Inspect one already-resolved element. Kept self-contained for ElementHandle.evaluate. */
export function inspectElementInPage(element: HTMLElement, input: InspectElementInput): ComponentInspection["elements"][number] {
  const selectorFor = (target: Element): string => {
    if (target.id) return `#${CSS.escape(target.id)}`;
    const parts: string[] = [];
    let current: Element | null = target;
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
  const selectedStyles = (style: CSSStyleDeclaration): Record<string, string> =>
    Object.fromEntries(
      input.styleProperties
        .map((property) => [property, style.getPropertyValue(property)] as const)
        .filter(([, value]) => value && value !== "none" && value !== "normal"),
    );
  const pseudoStyles = (target: Element, pseudo: "::before" | "::after") => {
    const style = getComputedStyle(target, pseudo);
    if (!style.content || style.content === "none") return null;
    return selectedStyles(style);
  };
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
}

export function inspectComponentInPage(input: {
  selector: string;
  maxMatches: number;
  styleProperties: readonly string[];
}): Omit<ComponentInspection, "metadata" | "warnings"> & { warning?: string } {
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

  // This inline inspector intentionally mirrors inspectElementInPage: evaluate callbacks
  // cannot close over module scope, while the exported single-element form is used by V2.
  const inspect = (element: HTMLElement): ComponentInspection["elements"][number] => {
    const selectorFor = (target: Element): string => {
      if (target.id) return `#${CSS.escape(target.id)}`;
      const parts: string[] = [];
      let current: Element | null = target;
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
    const selectedStyles = (style: CSSStyleDeclaration): Record<string, string> =>
      Object.fromEntries(
        input.styleProperties
          .map((property) => [property, style.getPropertyValue(property)] as const)
          .filter(([, value]) => value && value !== "none" && value !== "normal"),
      );
    const pseudoStyles = (target: Element, pseudo: "::before" | "::after") => {
      const style = getComputedStyle(target, pseudo);
      if (!style.content || style.content === "none") return null;
      return selectedStyles(style);
    };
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
      pseudoElements: { before: pseudoStyles(element, "::before"), after: pseudoStyles(element, "::after") },
      childStructure: [...element.children].slice(0, 40).map((child) => {
        const classes = [...child.classList].slice(0, 3).join(".");
        return `${child.tagName.toLowerCase()}${classes ? `.${classes}` : ""}`;
      }),
      outerHtml: element.outerHTML.slice(0, 12_000),
    };
  };

  return {
    selector: input.selector,
    matches: matches.length,
    elements: matches.slice(0, input.maxMatches).map(inspect),
  };
}
