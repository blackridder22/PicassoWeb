import type { Page } from "playwright";
import type { ElementMotion } from "./types.js";

export type InteractionState = "hover" | "focus";
export interface StateTransition {
  selector: string;
  state: InteractionState;
  changed: Record<string, { from: string; to: string }>;
}

interface TransitionTarget {
  selector: string;
  properties: string[];
  nodeId: number;
}

/** Self-contained because it runs via page.evaluate. */
function readTransitionValuesInPage(input: {
  targets: Array<{ selector: string; properties: string[] }>;
  disableTransitions: boolean;
}): Array<Record<string, string> | null> {
  return input.targets.map((target) => {
    let element: Element | null = null;
    try {
      element = document.querySelector(target.selector);
    } catch {
      return null;
    }
    if (!element) return null;
    const htmlElement = element as HTMLElement;
    const previousTransition = htmlElement.style.getPropertyValue("transition");
    const previousPriority = htmlElement.style.getPropertyPriority("transition");
    if (input.disableTransitions) htmlElement.style.setProperty("transition", "none", "important");
    const style = getComputedStyle(element);
    const values = Object.fromEntries(target.properties.map((property) => [property, style.getPropertyValue(property)]));
    if (input.disableTransitions) {
      if (previousTransition) htmlElement.style.setProperty("transition", previousTransition, previousPriority);
      else htmlElement.style.removeProperty("transition");
    }
    return values;
  });
}

export async function captureStateTransitions(
  page: Page,
  elements: ElementMotion[],
  states: InteractionState[],
  warnings: string[],
): Promise<StateTransition[]> {
  if (!states.length) return [];
  const candidates = elements.filter((element) => element.transitions.length > 0).slice(0, 40);
  if (!candidates.length) return [];
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1 })) as { root: { nodeId: number } };
    const targets: TransitionTarget[] = [];
    for (const candidate of candidates) {
      try {
        const response = (await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: candidate.selector })) as { nodeId?: number };
        if (!response.nodeId) continue;
        const declared = candidate.transitions.map((transition) => transition.property);
        const properties = declared.includes("all")
          ? ["color", "background-color", "border-color", "box-shadow", "opacity", "transform", "filter"]
          : [...new Set(declared)];
        targets.push({ selector: candidate.selector, properties, nodeId: response.nodeId });
      } catch {
        // A generated selector can become stale after a framework rerender; skip it.
      }
    }
    const serializable = targets.map(({ selector, properties }) => ({ selector, properties }));
    const baseline = await page.evaluate(readTransitionValuesInPage, { targets: serializable, disableTransitions: false });
    const output: StateTransition[] = [];
    for (const state of states) {
      const forced = state === "focus" ? ["focus", "focus-visible"] : ["hover"];
      try {
        for (const target of targets) {
          await cdp.send("CSS.forcePseudoState", { nodeId: target.nodeId, forcedPseudoClasses: forced });
        }
        const current = await page.evaluate(readTransitionValuesInPage, { targets: serializable, disableTransitions: true });
        for (let index = 0; index < targets.length; index += 1) {
          const from = baseline[index];
          const to = current[index];
          if (!from || !to) continue;
          const changed: StateTransition["changed"] = {};
          for (const property of targets[index]!.properties) {
            if (from[property] !== to[property]) changed[property] = { from: from[property] ?? "", to: to[property] ?? "" };
          }
          if (Object.keys(changed).length) output.push({ selector: targets[index]!.selector, state, changed });
        }
      } finally {
        for (const target of targets) {
          await cdp.send("CSS.forcePseudoState", { nodeId: target.nodeId, forcedPseudoClasses: [] }).catch(() => undefined);
        }
      }
    }
    return output;
  } catch (error) {
    warnings.push(`Interaction transition capture failed: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}
