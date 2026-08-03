import type { CDPSession, ElementHandle, Page } from "playwright";
import { STATE_PROPS } from "../shared/style-props.js";
import type { ComponentInspection, MatchedRule, Rect } from "./types.js";

type InspectedElement = ComponentInspection["elements"][number];
type ElementEnrichment = Partial<Pick<InspectedElement, "matchedRules" | "customProperties" | "boxModel" | "platformFonts" | "states">>;

export interface CdpEnrichmentOptions {
  includeMatchedRules: boolean;
  includeBoxModel: boolean;
  includePlatformFonts: boolean;
  includeStates: boolean;
}

interface StyleSheetHeader {
  sourceURL?: string;
}

interface CssProperty {
  name?: string;
  value?: string;
  important?: boolean;
}

interface CssStyle {
  cssProperties?: CssProperty[];
  range?: { startLine?: number };
}

interface CssRuleMatch {
  rule?: {
    selectorList?: { text?: string };
    origin?: string;
    styleSheetId?: string;
    style?: CssStyle;
  };
}

interface MatchedStylesResponse {
  inlineStyle?: CssStyle;
  matchedCSSRules?: CssRuleMatch[];
  inherited?: Array<{ inlineStyle?: CssStyle; matchedCSSRules?: CssRuleMatch[] }>;
}

interface StateSnapshot {
  selector: string;
  styles: Record<string, string>;
}

/** Self-contained because it is serialized into ElementHandle.evaluate. */
function snapshotStateInPage(
  root: Element,
  input: { properties: readonly string[]; maxDescendants: number },
): StateSnapshot[] {
  const selectorFor = (element: Element): string => {
    if (element === root) return ":scope";
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== root && parts.length < 4) {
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
  return [root, ...Array.from(root.querySelectorAll("*")).slice(0, input.maxDescendants)].map((element) => {
    const style = getComputedStyle(element);
    const styles: Record<string, string> = {};
    for (const property of input.properties) styles[property] = style.getPropertyValue(property);
    return { selector: selectorFor(element), styles };
  });
}

function propertiesFromStyle(style: CssStyle | undefined): Record<string, string> {
  const properties: Record<string, string> = {};
  for (const property of style?.cssProperties ?? []) {
    if (!property.name || property.value === undefined || property.value === "") continue;
    properties[property.name] = `${property.value.slice(0, 300)}${property.important ? " !important" : ""}`;
  }
  return properties;
}

function normalizeOrigin(origin: string | undefined): MatchedRule["origin"] {
  if (origin === "user-agent") return "user-agent";
  if (origin === "injected" || origin === "inspector") return "injected";
  return "author";
}

function quadToRect(quad: number[] | undefined): Rect | null {
  if (!quad || quad.length < 8) return null;
  const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
  const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  const round = (value: number) => Math.round(value * 100) / 100;
  return { x: round(left), y: round(top), width: round(right - left), height: round(bottom - top) };
}

function diffSnapshots(base: StateSnapshot[], state: StateSnapshot[]): {
  root: Record<string, string> | null;
  descendants: Array<{ selector: string; changed: Record<string, string> }>;
} {
  const baseBySelector = new Map(base.map((entry) => [entry.selector, entry.styles] as const));
  const changedEntries: Array<{ selector: string; changed: Record<string, string> }> = [];
  for (const entry of state) {
    const resting = baseBySelector.get(entry.selector);
    if (!resting) continue;
    const changed: Record<string, string> = {};
    for (const property of STATE_PROPS) {
      if (entry.styles[property] !== undefined && entry.styles[property] !== resting[property]) {
        changed[property] = entry.styles[property]!;
      }
    }
    if (Object.keys(changed).length) changedEntries.push({ selector: entry.selector, changed });
  }
  const root = changedEntries.find((entry) => entry.selector === ":scope")?.changed ?? null;
  return { root, descendants: changedEntries.filter((entry) => entry.selector !== ":scope") };
}

async function resolveTaggedNodeId(
  cdp: CDPSession,
  rootNodeId: number,
  attributeValue: string,
): Promise<number | null> {
  const selector = `[data-pw-inspect="${attributeValue}"]`;
  const direct = (await cdp.send("DOM.querySelectorAll", { nodeId: rootNodeId, selector })) as { nodeIds?: number[] };
  if (direct.nodeIds?.[0]) return direct.nodeIds[0];

  const search = (await cdp.send("DOM.performSearch", { query: selector, includeUserAgentShadowDOM: true })) as {
    searchId: string;
    resultCount: number;
  };
  try {
    if (!search.resultCount) return null;
    const result = (await cdp.send("DOM.getSearchResults", {
      searchId: search.searchId,
      fromIndex: 0,
      toIndex: Math.min(1, search.resultCount),
    })) as { nodeIds?: number[] };
    return result.nodeIds?.[0] ?? null;
  } finally {
    await cdp.send("DOM.discardSearchResults", { searchId: search.searchId }).catch(() => undefined);
  }
}

function collectCustomPropertyNames(response: MatchedStylesResponse): Set<string> {
  const names = new Set<string>();
  const visitStyle = (style: CssStyle | undefined): void => {
    for (const property of style?.cssProperties ?? []) {
      if (property.name?.startsWith("--")) names.add(property.name);
      for (const match of property.value?.matchAll(/var\(\s*(--[\w-]+)/g) ?? []) {
        if (match[1]) names.add(match[1]);
      }
    }
  };
  visitStyle(response.inlineStyle);
  for (const match of response.matchedCSSRules ?? []) visitStyle(match.rule?.style);
  for (const inherited of response.inherited ?? []) {
    visitStyle(inherited.inlineStyle);
    for (const match of inherited.matchedCSSRules ?? []) visitStyle(match.rule?.style);
  }
  return names;
}

async function matchedRuleEnrichment(
  cdp: CDPSession,
  handle: ElementHandle<Element>,
  nodeId: number,
  headers: Map<string, StyleSheetHeader>,
): Promise<Pick<ElementEnrichment, "matchedRules" | "customProperties">> {
  const response = (await cdp.send("CSS.getMatchedStylesForNode", { nodeId })) as MatchedStylesResponse;
  const rules: MatchedRule[] = [];
  if (response.inlineStyle) {
    const properties = propertiesFromStyle(response.inlineStyle);
    if (Object.keys(properties).length) rules.push({ selector: "style attribute", origin: "inline", properties });
  }
  for (const match of response.matchedCSSRules ?? []) {
    if (rules.length >= 25) break;
    const rule = match.rule;
    const properties = propertiesFromStyle(rule?.style);
    if (!Object.keys(properties).length) continue;
    const header = rule?.styleSheetId ? headers.get(rule.styleSheetId) : undefined;
    const line = rule?.style?.range?.startLine;
    rules.push({
      selector: rule?.selectorList?.text?.slice(0, 500) || "<unknown>",
      origin: normalizeOrigin(rule?.origin),
      ...(header?.sourceURL ? { stylesheetUrl: header.sourceURL } : {}),
      ...(typeof line === "number" ? { line: line + 1 } : {}),
      properties,
    });
  }

  const names = [...collectCustomPropertyNames(response)].slice(0, 80);
  const customProperties = names.length
    ? await handle.evaluate((element, propertyNames) => {
        const style = getComputedStyle(element);
        return Object.fromEntries(
          propertyNames
            .map((name) => [name, style.getPropertyValue(name).trim().slice(0, 300)] as const)
            .filter(([, value]) => value.length > 0),
        );
      }, names)
    : {};
  return { matchedRules: rules, customProperties };
}

async function captureStates(
  cdp: CDPSession,
  handle: ElementHandle<Element>,
  nodeId: number,
): Promise<NonNullable<InspectedElement["states"]>> {
  const snapshot = () => handle.evaluate(snapshotStateInPage, { properties: STATE_PROPS, maxDescendants: 25 });
  const baseline = await snapshot();
  const states: Array<{ key: "hover" | "focus" | "active"; pseudo: string[] }> = [
    { key: "hover", pseudo: ["hover"] },
    { key: "focus", pseudo: ["focus", "focus-visible"] },
    { key: "active", pseudo: ["hover", "active"] },
  ];
  const output: NonNullable<InspectedElement["states"]> = {};
  for (const state of states) {
    try {
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: state.pseudo });
      const delta = diffSnapshots(baseline, await snapshot());
      if (delta.root) output[state.key] = delta.root;
      if (delta.descendants.length) output[`${state.key}Descendants` as const] = delta.descendants;
    } finally {
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
    }
  }
  return output;
}

export async function enrichInspectedElements(
  page: Page,
  handles: Array<ElementHandle<Element>>,
  options: CdpEnrichmentOptions,
  warnings: string[],
): Promise<ElementEnrichment[]> {
  if (!handles.length || !Object.values(options).some(Boolean)) return handles.map(() => ({}));
  const cdp = await page.context().newCDPSession(page);
  const headers = new Map<string, StyleSheetHeader>();
  cdp.on("CSS.styleSheetAdded", (event) => {
    const header = (event as { header?: { styleSheetId?: string; sourceURL?: string } }).header;
    if (header?.styleSheetId) {
      headers.set(header.styleSheetId, header.sourceURL ? { sourceURL: header.sourceURL } : {});
    }
  });
  const token = `pw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const tags = handles.map((_, index) => `${token}-${index}`);
  await Promise.all(handles.map((handle, index) => handle.evaluate((element, tag) => element.setAttribute("data-pw-inspect", tag), tags[index]!)));

  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1, pierce: true })) as { root: { nodeId: number } };
    const nodeIds: Array<number | null> = [];
    for (const tag of tags) nodeIds.push(await resolveTaggedNodeId(cdp, root.nodeId, tag));

    const results: ElementEnrichment[] = [];
    for (let index = 0; index < handles.length; index += 1) {
      const handle = handles[index]!;
      const nodeId = nodeIds[index];
      if (!nodeId) {
        warnings.push(`CDP could not correlate inspected element ${index + 1}; evaluate-side details were preserved.`);
        results.push({});
        continue;
      }
      const enrichment: ElementEnrichment = {};
      if (options.includeMatchedRules) {
        try {
          Object.assign(enrichment, await matchedRuleEnrichment(cdp, handle, nodeId, headers));
        } catch (error) {
          warnings.push(`Matched-rule capture failed for element ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (options.includeBoxModel) {
        try {
          const { model } = (await cdp.send("DOM.getBoxModel", { nodeId })) as {
            model?: { content?: number[]; padding?: number[]; border?: number[]; margin?: number[] };
          };
          const content = quadToRect(model?.content);
          const padding = quadToRect(model?.padding);
          const border = quadToRect(model?.border);
          const margin = quadToRect(model?.margin);
          if (content && padding && border && margin) enrichment.boxModel = { content, padding, border, margin };
        } catch (error) {
          warnings.push(`Box-model capture failed for element ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (options.includePlatformFonts) {
        try {
          const response = (await cdp.send("CSS.getPlatformFontsForNode", { nodeId })) as {
            fonts?: Array<{ familyName?: string; isCustomFont?: boolean; glyphCount?: number }>;
          };
          enrichment.platformFonts = (response.fonts ?? []).map((font) => ({
            family: font.familyName ?? "",
            isCustomFont: Boolean(font.isCustomFont),
            glyphCount: font.glyphCount ?? 0,
          }));
        } catch (error) {
          warnings.push(`Platform-font capture failed for element ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (options.includeStates) {
        try {
          const states = await captureStates(cdp, handle, nodeId);
          if (Object.keys(states).length) enrichment.states = states;
        } catch (error) {
          warnings.push(`Interaction-state capture failed for element ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      results.push(enrichment);
    }
    return results;
  } finally {
    await Promise.all(handles.map((handle) => handle.evaluate((element) => element.removeAttribute("data-pw-inspect")).catch(() => undefined)));
    await cdp.detach().catch(() => undefined);
  }
}
