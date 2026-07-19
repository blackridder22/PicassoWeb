export type UsageKind =
  | "text"
  | "background"
  | "border"
  | "decoration"
  | "fill"
  | "stroke"
  | "token";

export interface ColorUsage {
  color: string;
  count: number;
  usages: Partial<Record<UsageKind, number>>;
  examples: string[];
  variables: string[];
}

export interface CssVariable {
  name: string;
  value: string;
  kind: "color" | "typography" | "spacing" | "radius" | "shadow" | "other";
}

export interface FontSummary {
  family: string;
  count: number;
  weights: string[];
  styles: string[];
  examples: string[];
}

export interface TextStyleSummary {
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  fontStyle: string;
  lineHeight: string;
  letterSpacing: string;
  textTransform: string;
  count: number;
  examples: string[];
}

export interface ComponentExample {
  selector: string;
  tagName: string;
  text: string;
  role?: string;
  classes: string[];
  width: number;
  height: number;
}

export interface ComponentSummary {
  type: string;
  count: number;
  variants: number;
  examples: ComponentExample[];
}

export interface DesignPrimitives {
  borderRadii: Array<{ value: string; count: number }>;
  shadows: Array<{ value: string; count: number }>;
  spacing: Array<{ value: string; count: number }>;
}

export interface SiteMetadata {
  requestedUrl: string;
  finalUrl: string;
  title: string;
  description: string;
  language: string;
  viewport: { width: number; height: number };
  analyzedElements: number;
  totalElements: number;
  truncated: boolean;
  analyzedAt: string;
}

export interface SiteAnalysis {
  metadata: SiteMetadata;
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
    bounds: { x: number; y: number; width: number; height: number };
    computedStyles: Record<string, string>;
    pseudoElements: {
      before: Record<string, string> | null;
      after: Record<string, string> | null;
    };
    childStructure: string[];
    outerHtml: string;
  }>;
  warnings: string[];
}

export interface AnalyzeOptions {
  maxElements: number;
  maxComponentExamples: number;
  includeHidden: boolean;
}
