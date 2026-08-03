import type { ToolMetadata, WaapiAnimationRecord } from "../../types.js";

export interface KeyframeAnimation {
  name: string;
  frames: Array<{ offset: string; styles: Record<string, string> }>;
  usedBy?: string[];
}

export interface ElementMotion {
  selector: string;
  animations: Array<{
    name: string;
    duration: string;
    timingFunction: string;
    delay: string;
    iterationCount: string;
    direction: string;
    fillMode: string;
    durationMs?: number;
    delayMs?: number;
    iterations?: number | "infinite";
    timeline?: string;
    rangeStart?: string;
    rangeEnd?: string;
    scrollTimelineName?: string;
    scrollTimelineAxis?: string;
    viewTimelineName?: string;
    viewTimelineAxis?: string;
  }>;
  transitions: Array<{
    property: string;
    duration: string;
    timingFunction: string;
    delay: string;
    durationMs?: number;
    delayMs?: number;
  }>;
}

export interface ScrollReveal {
  selector: string;
  initial: Record<string, string>;
  final: Record<string, string>;
}

export interface AnimationExtraction {
  metadata: ToolMetadata;
  keyframes: KeyframeAnimation[];
  animatedElements: ElementMotion[];
  scrollReveals: ScrollReveal[];
  libraries: Array<{ name: string; evidence: string; selectors: string[] }>;
  waapiAnimations?: WaapiAnimationRecord[];
  stateTransitions?: Array<{
    selector: string;
    state: "hover" | "focus";
    changed: Record<string, { from: string; to: string }>;
  }>;
  generatedCss?: string;
  warnings: string[];
}
