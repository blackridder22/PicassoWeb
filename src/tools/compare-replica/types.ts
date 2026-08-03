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
  aaPixels?: number;
  totalPixels: number;
  worstRegions: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    mismatchPercent: number;
    attribution?: {
      originalSelector?: string;
      replicaSelector?: string;
      sameSelector: boolean;
      styleDeltas: Record<string, { original: string; replica: string }>;
    };
  }>;
  determinismCheck?: { expected: number; passed: boolean };
  sections?: Array<{
    label: string;
    original: { y: number; height: number };
    replica: { y: number; height: number };
    matchPercent: number;
  }>;
  diffImage?: { mimeType: string; data: string };
  warnings: string[];
}
