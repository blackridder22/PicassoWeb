import type { SiteMetadata } from "../../types.js";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MatchedRule {
  selector: string;
  origin: "author" | "user-agent" | "inline" | "injected";
  stylesheetUrl?: string;
  line?: number;
  properties: Record<string, string>;
}

export interface PlatformFont {
  family: string;
  isCustomFont: boolean;
  glyphCount: number;
}

export interface DescendantStateChange {
  selector: string;
  changed: Record<string, string>;
}

export interface ComponentInspection {
  metadata: Pick<SiteMetadata, "requestedUrl" | "finalUrl" | "title" | "analyzedAt">;
  selector: string;
  matches: number;
  elements: Array<{
    selector: string;
    tagName: string;
    role?: string;
    text: string;
    attributes: Record<string, string>;
    bounds: Rect;
    computedStyles: Record<string, string>;
    pseudoElements: {
      before: Record<string, string> | null;
      after: Record<string, string> | null;
    };
    childStructure: string[];
    outerHtml: string;
    states?: {
      hover?: Record<string, string>;
      focus?: Record<string, string>;
      active?: Record<string, string>;
      hoverDescendants?: DescendantStateChange[];
      focusDescendants?: DescendantStateChange[];
      activeDescendants?: DescendantStateChange[];
    };
    matchedRules?: MatchedRule[];
    customProperties?: Record<string, string>;
    boxModel?: { content: Rect; padding: Rect; border: Rect; margin: Rect };
    platformFonts?: PlatformFont[];
    targeting?: { mode: "selector" | "role" | "text"; frame?: string };
  }>;
  warnings: string[];
}
