import type { LayoutNode } from "./types.js";

export interface LayoutSnapshot {
  root: LayoutNode | null;
  nodeCount: number;
  truncated: boolean;
  warnings: string[];
}

export function extractLayoutInPage(options: {
  rootSelector: string;
  maxDepth: number;
  maxNodes: number;
}): LayoutSnapshot {
  const warnings: string[] = [];
  let rootElement: Element | null;
  try {
    rootElement = document.querySelector(options.rootSelector);
  } catch (error) {
    return { root: null, nodeCount: 0, truncated: false, warnings: [`Invalid rootSelector: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (!rootElement) return { root: null, nodeCount: 0, truncated: false, warnings: [`No element matched rootSelector "${options.rootSelector}".`] };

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
  const isVisible = (element: Element): boolean => {
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
  };
  const round = (value: number): number => Math.round(value);
  const roundedRect = (rect: DOMRect): LayoutNode["bounds"] => ({
    x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height),
  });

  const clippedRect = (element: Element, bounds: LayoutNode["bounds"]): LayoutNode["visibleRect"] | undefined => {
    const source = element.getBoundingClientRect();
    let left = source.left;
    let right = source.right;
    let top = source.top;
    let bottom = source.bottom;
    let current = element.parentElement;
    let walked = 0;
    let clipped = false;
    while (current && walked < 20) {
      const style = getComputedStyle(current);
      const clipsX = /^(?:hidden|clip|scroll|auto|overlay)$/.test(style.overflowX);
      const clipsY = /^(?:hidden|clip|scroll|auto|overlay)$/.test(style.overflowY);
      if (clipsX || clipsY) {
        const rect = current.getBoundingClientRect();
        if (clipsX) {
          left = Math.max(left, rect.left);
          right = Math.min(right, rect.right);
        }
        if (clipsY) {
          top = Math.max(top, rect.top);
          bottom = Math.min(bottom, rect.bottom);
        }
        clipped = true;
      }
      current = current.parentElement;
      walked += 1;
    }
    if (!clipped) return undefined;
    if (right <= left || bottom <= top) return null;
    const visible = { x: round(left), y: round(top), width: round(right - left), height: round(bottom - top) };
    if (visible.x === bounds.x && visible.y === bounds.y && visible.width === bounds.width && visible.height === bounds.height) return undefined;
    return visible;
  };

  const createsStackingContext = (element: Element, style: CSSStyleDeclaration): boolean => {
    const positionedWithZ = style.position !== "static" && style.zIndex !== "auto";
    const willChange = style.willChange.split(",").map((value) => value.trim());
    return positionedWithZ || style.position === "fixed" || style.position === "sticky" || Number(style.opacity) < 1 ||
      style.transform !== "none" || style.filter !== "none" || style.clipPath !== "none" || style.perspective !== "none" ||
      style.isolation === "isolate" || style.mixBlendMode !== "normal" ||
      willChange.some((value) => ["transform", "filter", "opacity", "clip-path", "perspective"].includes(value)) ||
      /(?:layout|paint|strict|content)/.test(style.contain) || element === document.documentElement;
  };

  const makeNode = (element: Element): LayoutNode => {
    const style = getComputedStyle(element);
    const bounds = roundedRect(element.getBoundingClientRect());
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
      .join(" ").replace(/\s+/g, " ").slice(0, 120);
    const htmlElement = element as HTMLElement;
    const overflowScrolls = /^(?:auto|scroll|overlay)$/.test(style.overflowX) || /^(?:auto|scroll|overlay)$/.test(style.overflowY);
    const isScrollContainer = overflowScrolls && (htmlElement.scrollWidth > htmlElement.clientWidth || htmlElement.scrollHeight > htmlElement.clientHeight);
    const positionMode = style.position === "sticky" || style.position === "fixed" ? style.position : null;
    const visibleRect = clippedRect(element, bounds);
    const parentDisplay = element.parentElement ? getComputedStyle(element.parentElement).display : "";
    const isGridItem = parentDisplay === "grid" || parentDisplay === "inline-grid";
    const gridValues = [style.gridRowStart, style.gridColumnStart, style.gridRowEnd, style.gridColumnEnd];
    const gridArea = isGridItem && gridValues.some((value) => value && value !== "auto") ? gridValues.join(" / ") : null;
    const isFlexItem = parentDisplay === "flex" || parentDisplay === "inline-flex";
    const grow = Number.parseFloat(style.flexGrow) || 0;
    const shrink = Number.parseFloat(style.flexShrink);
    const order = Number.parseInt(style.order, 10) || 0;
    const nonDefaultFlex = isFlexItem && (grow !== 0 || shrink !== 1 || style.flexBasis !== "auto" || style.alignSelf !== "auto" || order !== 0);

    return {
      tag: element.tagName.toLowerCase(),
      ...(element.id ? { id: element.id } : {}),
      ...(classes.length ? { classes } : {}),
      ...(role ? { role } : {}),
      ...(section ? { section } : {}),
      ...(ownText ? { text: ownText } : {}),
      bounds,
      styles,
      ...(isScrollContainer ? {
        isScrollContainer: true as const,
        scroll: { width: htmlElement.scrollWidth, height: htmlElement.scrollHeight, top: htmlElement.scrollTop, left: htmlElement.scrollLeft },
      } : {}),
      ...(positionMode ? { positionMode } : {}),
      ...(createsStackingContext(element, style) ? { stackingContext: true as const } : {}),
      ...(visibleRect !== undefined ? { visibleRect } : {}),
      ...(Number(style.opacity) === 0 ? { hiddenBy: "opacity" as const } : {}),
      ...(style.display === "grid" || style.display === "inline-grid" ? {
        grid: {
          templateColumns: style.gridTemplateColumns,
          templateRows: style.gridTemplateRows,
          autoFlow: style.gridAutoFlow,
          rowGap: style.rowGap,
          columnGap: style.columnGap,
        },
      } : {}),
      ...(gridArea ? { gridArea } : {}),
      ...(nonDefaultFlex ? {
        flexItem: {
          grow,
          shrink: Number.isFinite(shrink) ? shrink : 1,
          basis: style.flexBasis,
          ...(style.alignSelf !== "auto" ? { alignSelf: style.alignSelf } : {}),
          ...(order !== 0 ? { order } : {}),
        },
      } : {}),
    };
  };

  interface QueueEntry { element: Element; depth: number; parent: LayoutNode | null }
  const queue: QueueEntry[] = [{ element: rootElement, depth: 0, parent: null }];
  let queueIndex = 0;
  let nodeCount = 0;
  let root: LayoutNode | null = null;
  while (queueIndex < queue.length && nodeCount < options.maxNodes) {
    const entry = queue[queueIndex++]!;
    const node = makeNode(entry.element);
    nodeCount += 1;
    if (entry.parent) {
      if (!entry.parent.children) entry.parent.children = [];
      entry.parent.children.push(node);
    } else {
      root = node;
    }
    if (entry.depth < options.maxDepth) {
      for (const child of Array.from(entry.element.children)) {
        if (isVisible(child)) queue.push({ element: child, depth: entry.depth + 1, parent: node });
      }
    }
  }
  const truncated = queueIndex < queue.length;

  const collapse = (node: LayoutNode): LayoutNode => {
    if (node.children?.length) node.children = node.children.map(collapse);
    const meaningfulStyles = Object.entries(node.styles).filter(([property, value]) => {
      if (property === "overflow" && value === "visible") return false;
      if (property === "position" && value === "static") return false;
      if (property === "flex-direction" && value === "row" && node.styles.display !== "flex" && node.styles.display !== "inline-flex") return false;
      if (property === "flex-wrap" && value === "nowrap" && node.styles.display !== "flex" && node.styles.display !== "inline-flex") return false;
      return true;
    });
    if (node.children?.length === 1 && meaningfulStyles.length <= 1 && !node.section && !node.text) {
      const child = node.children[0]!;
      child.collapsedWrappers = (child.collapsedWrappers ?? 0) + (node.collapsedWrappers ?? 0) + 1;
      return child;
    }
    return node;
  };
  return { root: root ? collapse(root) : null, nodeCount, truncated, warnings };
}
