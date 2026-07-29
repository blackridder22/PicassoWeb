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
    states?: {
      hover?: Record<string, string>;
      focus?: Record<string, string>;
      active?: Record<string, string>;
    };
  }>;
  warnings: string[];
}

export interface AnalyzeOptions {
  maxElements: number;
  maxComponentExamples: number;
  includeHidden: boolean;
}

export type ToolMetadata = Pick<SiteMetadata, "requestedUrl" | "finalUrl" | "title" | "analyzedAt">;

export interface ScreenshotResult {
  metadata: ToolMetadata;
  mode: "viewport" | "fullPage" | "element";
  mimeType: string;
  data: string;
  bytes: number;
  savedPath?: string;
  selector?: string;
  warnings: string[];
}

export type AssetType = "image" | "svg" | "font" | "video" | "favicon" | "background";

export interface AssetRef {
  type: AssetType;
  url?: string;
  selector: string;
  alt?: string;
  width?: number;
  height?: number;
  inlineSvg?: string;
  poster?: string;
}

export interface AssetManifestEntry {
  file: string;
  type: AssetType;
  originalUrl?: string;
  bytes?: number;
  contentType?: string;
  width?: number;
  height?: number;
  alt?: string;
  usedBy: string[];
}

export interface AssetExtraction {
  metadata: ToolMetadata;
  outputDir: string;
  assets: AssetManifestEntry[];
  inlineSvgs: Array<{ file: string; selector: string; markup: string }>;
  skipped: Array<{ url: string; reason: string }>;
  warnings: string[];
}

export interface KeyframeAnimation {
  name: string;
  frames: Array<{ offset: string; styles: Record<string, string> }>;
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
  }>;
  transitions: Array<{
    property: string;
    duration: string;
    timingFunction: string;
    delay: string;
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
  warnings: string[];
}

export interface LayoutNode {
  tag: string;
  id?: string;
  classes?: string[];
  role?: string;
  section?: string;
  text?: string;
  bounds: { x: number; y: number; width: number; height: number };
  styles: Record<string, string>;
  children?: LayoutNode[];
}

export interface LayoutExtraction {
  metadata: ToolMetadata;
  root: LayoutNode | null;
  nodeCount: number;
  truncated: boolean;
  warnings: string[];
}

export interface InteractionCapture {
  metadata: ToolMetadata;
  triggersFound: number;
  interactions: Array<{
    trigger: { selector: string; text: string; action: "click" | "hover"; reason: string };
    revealed: Array<{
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
    }>;
    screenshotPath?: string;
    screenshot?: { mimeType: string; data: string };
  }>;
  warnings: string[];
}

export interface ResponsiveExtraction {
  metadata: ToolMetadata;
  breakpoints: number[];
  mediaQueries: Array<{ condition: string; ruleCount: number; sampleSelectors: string[] }>;
  viewports: Array<{
    width: number;
    pageHeight: number;
    layout: LayoutNode | null;
    screenshotPath?: string;
  }>;
  warnings: string[];
}

export interface CompareResult {
  metadata: {
    originalUrl: string;
    replicaSource: string;
    analyzedAt: string;
  };
  viewport: { width: number; height: number };
  original: { width: number; height: number };
  replica: { width: number; height: number };
  compared: { width: number; height: number };
  matchPercent: number;
  mismatchedPixels: number;
  totalPixels: number;
  worstRegions: Array<{ x: number; y: number; width: number; height: number; mismatchPercent: number }>;
  diffImage?: { mimeType: string; data: string };
  warnings: string[];
}

export interface ReplicationKitSummary {
  topColors: string[];
  fonts: string[];
  componentTypes: string[];
  layoutSections: string[];
  keyframes: number;
  animatedElements: number;
  scrollReveals: number;
  libraries: string[];
  assetsDownloaded: number;
  inlineSvgs: number;
  skippedAssets: number;
}

export interface ReplicationKit {
  metadata: ToolMetadata;
  outputDir: string;
  files: string[];
  summary: ReplicationKitSummary;
  screenshot?: { mimeType: string; data: string };
  warnings: string[];
}

export interface SectionClone {
  metadata: ToolMetadata;
  selector: string;
  html: string;
  css: string;
  assets: AssetManifestEntry[];
  assetRefs: AssetRef[];
  screenshot?: { mimeType: string; data: string };
  warnings: string[];
}
