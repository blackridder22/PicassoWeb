import type { ElementMotion, KeyframeAnimation, ScrollReveal } from "./types.js";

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
  const splitList = (value: string): string[] => (value ? value.split(",").map((part) => part.trim()) : []);
  const valueAt = (values: string[], index: number): string => values[index] ?? values[0] ?? "";

  const keyframes: KeyframeAnimation[] = [];
  const keyframeNames = new Set<string>();
  let inaccessibleSheets = 0;
  const walk = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if (rule.constructor.name === "CSSKeyframesRule" || rule.type === 7) {
        const keyframe = rule as CSSKeyframesRule;
        if (keyframeNames.has(keyframe.name)) continue;
        keyframeNames.add(keyframe.name);
        keyframes.push({
          name: keyframe.name,
          frames: Array.from(keyframe.cssRules).map((frame) => {
            const frameRule = frame as CSSKeyframeRule;
            const styles: Record<string, string> = {};
            for (let index = 0; index < frameRule.style.length; index += 1) {
              const property = frameRule.style[index]!;
              styles[property] = frameRule.style.getPropertyValue(property);
            }
            return { offset: frameRule.keyText, styles };
          }),
        });
      } else if ("cssRules" in rule) {
        try {
          walk((rule as CSSGroupingRule).cssRules);
        } catch {
          // Inaccessible nested group.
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
  if (inaccessibleSheets) warnings.push(`${inaccessibleSheets} cross-origin stylesheet(s) had unreadable @keyframes; a raw-CSS fallback was attempted.`);

  const elements = Array.from(document.querySelectorAll<HTMLElement>("*")).slice(0, options.maxElements);
  const animatedElements: ElementMotion[] = [];
  const defaultTimeline = (value: string): boolean => value === "" || value === "none" || value === "auto" || value === "normal";
  for (const element of elements) {
    const style = getComputedStyle(element);
    const names = splitList(style.animationName).filter((name) => name && name !== "none");
    const transitionProps = splitList(style.transitionProperty).filter((property) => property && property !== "none");
    const transitionDurations = splitList(style.transitionDuration);
    const hasTransition = transitionDurations.some((duration) => duration && duration !== "0s");
    if (!names.length && !(hasTransition && transitionProps.length)) continue;

    const durations = splitList(style.animationDuration);
    const timings = splitList(style.animationTimingFunction);
    const delays = splitList(style.animationDelay);
    const iterations = splitList(style.animationIterationCount);
    const directions = splitList(style.animationDirection);
    const fills = splitList(style.animationFillMode);
    const timelines = splitList(style.getPropertyValue("animation-timeline"));
    const rangeStarts = splitList(style.getPropertyValue("animation-range-start"));
    const rangeEnds = splitList(style.getPropertyValue("animation-range-end"));
    const scrollTimelineName = style.getPropertyValue("scroll-timeline-name").trim();
    const scrollTimelineAxis = style.getPropertyValue("scroll-timeline-axis").trim();
    const viewTimelineName = style.getPropertyValue("view-timeline-name").trim();
    const viewTimelineAxis = style.getPropertyValue("view-timeline-axis").trim();
    const animations = names.map((name, index) => {
      const timeline = valueAt(timelines, index);
      const rangeStart = valueAt(rangeStarts, index);
      const rangeEnd = valueAt(rangeEnds, index);
      return {
        name,
        duration: valueAt(durations, index),
        timingFunction: valueAt(timings, index),
        delay: valueAt(delays, index),
        iterationCount: valueAt(iterations, index),
        direction: valueAt(directions, index),
        fillMode: valueAt(fills, index),
        ...(!defaultTimeline(timeline) ? { timeline } : {}),
        ...(!defaultTimeline(rangeStart) ? { rangeStart } : {}),
        ...(!defaultTimeline(rangeEnd) ? { rangeEnd } : {}),
        ...(!defaultTimeline(scrollTimelineName) ? { scrollTimelineName } : {}),
        ...(!defaultTimeline(scrollTimelineAxis) ? { scrollTimelineAxis } : {}),
        ...(!defaultTimeline(viewTimelineName) ? { viewTimelineName } : {}),
        ...(!defaultTimeline(viewTimelineAxis) ? { viewTimelineAxis } : {}),
      };
    });
    const transitionTimings = splitList(style.transitionTimingFunction);
    const transitionDelays = splitList(style.transitionDelay);
    const transitions = transitionProps.map((property, index) => ({
      property,
      duration: valueAt(transitionDurations, index),
      timingFunction: valueAt(transitionTimings, index),
      delay: valueAt(transitionDelays, index),
    }));
    if (animatedElements.length < 400) animatedElements.push({ selector: selectorFor(element), animations, transitions });
  }

  const libraries: AnimationSnapshot["libraries"] = [];
  const globalWindow = window as unknown as Record<string, unknown>;
  const collectSelectors = (selector: string, limit = 8): string[] => {
    try {
      return Array.from(document.querySelectorAll(selector)).slice(0, limit).map(selectorFor);
    } catch {
      return [];
    }
  };
  if (globalWindow.gsap || globalWindow.TweenMax || globalWindow.ScrollTrigger) libraries.push({ name: "GSAP", evidence: "window.gsap / ScrollTrigger present", selectors: [] });
  const framer = collectSelectors("[data-framer-name], [data-framer-component-type]");
  if (framer.length || globalWindow.__framer__ || document.querySelector("[data-framer-appear-id]")) libraries.push({ name: "Framer Motion", evidence: "data-framer-* attributes present", selectors: framer });
  const aos = collectSelectors("[data-aos]");
  if (aos.length || globalWindow.AOS) libraries.push({ name: "AOS", evidence: "data-aos attributes present", selectors: aos });
  const lottie = collectSelectors("lottie-player, dotlottie-player, [data-animation-path]");
  if (lottie.length || globalWindow.lottie || globalWindow.bodymovin) libraries.push({ name: "Lottie", evidence: "lottie player elements or global present", selectors: lottie });
  const timelineNodes = elements.filter((element) => {
    const style = getComputedStyle(element);
    return !defaultTimeline(style.getPropertyValue("scroll-timeline-name")) || !defaultTimeline(style.getPropertyValue("view-timeline-name")) || !defaultTimeline(style.getPropertyValue("animation-timeline"));
  }).slice(0, 8).map(selectorFor);
  if (timelineNodes.length) libraries.push({ name: "CSS Scroll-driven animations", evidence: "scroll-timeline / view-timeline / animation-timeline in use", selectors: timelineNodes });

  const scrollReveals: ScrollReveal[] = [];
  if (options.includeScrollEffects) {
    const revealProps = ["opacity", "transform", "clip-path", "visibility", "filter"] as const;
    const candidates = elements.filter((element) => {
      const style = getComputedStyle(element);
      return element.hasAttribute("data-aos") || element.hasAttribute("data-framer-appear-id") || Number(style.opacity) < 1 || (style.transform !== "none" && style.transform !== "matrix(1, 0, 0, 1, 0, 0)") || style.transitionDuration !== "0s";
    }).slice(0, 300);
    const record = (element: Element): Record<string, string> => {
      const style = getComputedStyle(element);
      return Object.fromEntries(revealProps.map((property) => [property, style.getPropertyValue(property)]));
    };
    const initial = candidates.map((element) => ({ element, styles: record(element) }));
    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    for (let index = 0; index < options.maxScrolls; index += 1) {
      const before = window.scrollY;
      window.scrollBy(0, Math.max(300, Math.floor(window.innerHeight * 0.8)));
      await pause(140);
      if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2 || window.scrollY === before) break;
    }
    await pause(200);
    for (const entry of initial) {
      const final = record(entry.element);
      if (revealProps.some((property) => final[property] !== entry.styles[property]) && scrollReveals.length < 200) {
        scrollReveals.push({ selector: selectorFor(entry.element), initial: entry.styles, final });
      }
    }
    window.scrollTo(0, 0);
    await pause(60);
  }
  const users = new Map<string, Set<string>>();
  for (const element of animatedElements) {
    for (const animation of element.animations) {
      let selectors = users.get(animation.name);
      if (!selectors) {
        selectors = new Set<string>();
        users.set(animation.name, selectors);
      }
      selectors.add(element.selector);
    }
  }
  return {
    keyframes: keyframes.map((keyframe) => ({ ...keyframe, usedBy: [...(users.get(keyframe.name) ?? [])] })),
    animatedElements,
    scrollReveals,
    libraries,
    warnings,
  };
}
