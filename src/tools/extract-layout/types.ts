import type { ToolMetadata } from "../../types.js";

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
  collapsedWrappers?: number;
  isScrollContainer?: true;
  scroll?: { width: number; height: number; top: number; left: number };
  positionMode?: "sticky" | "fixed";
  stackingContext?: true;
  visibleRect?: { x: number; y: number; width: number; height: number } | null;
  hiddenBy?: "opacity";
  grid?: {
    templateColumns: string;
    templateRows: string;
    autoFlow: string;
    rowGap: string;
    columnGap: string;
  };
  gridArea?: string;
  flexItem?: {
    grow: number;
    shrink: number;
    basis: string;
    alignSelf?: string;
    order?: number;
  };
}

export interface LayoutExtraction {
  metadata: ToolMetadata;
  root: LayoutNode | null;
  nodeCount: number;
  truncated: boolean;
  warnings: string[];
}
