import type { ElementMotion, KeyframeAnimation } from "./types.js";

export interface GeneratedCssResult {
  css: string;
  truncated: boolean;
}

export function generateMotionCss(
  keyframes: KeyframeAnimation[],
  elements: ElementMotion[],
  maxBytes = 50_000,
): GeneratedCssResult {
  const blocks: string[] = [];
  for (const keyframe of keyframes) {
    const frames = keyframe.frames.map((frame) => {
      const declarations = Object.entries(frame.styles).map(([property, value]) => `    ${property}: ${value};`).join("\n");
      return `  ${frame.offset} {\n${declarations}\n  }`;
    }).join("\n");
    blocks.push(`@keyframes ${keyframe.name} {\n${frames}\n}`);
  }
  for (const element of elements) {
    if (element.animations.length) {
      const animations = element.animations.map((animation) => [
        animation.name,
        animation.duration,
        animation.timingFunction,
        animation.delay,
        animation.iterationCount,
        animation.direction,
        animation.fillMode,
      ].filter(Boolean).join(" ")).join(", ");
      blocks.push(`${element.selector} {\n  animation: ${animations};\n}`);
    }
    if (element.transitions.length) {
      const transitions = element.transitions.map((transition) => [
        transition.property,
        transition.duration,
        transition.timingFunction,
        transition.delay,
      ].filter(Boolean).join(" ")).join(", ");
      blocks.push(`${element.selector} {\n  transition: ${transitions};\n}`);
    }
  }
  const css = `${blocks.join("\n\n")}\n`;
  if (Buffer.byteLength(css, "utf8") <= maxBytes) return { css, truncated: false };
  return { css: Buffer.from(css, "utf8").subarray(0, Math.max(0, maxBytes - 24)).toString("utf8") + "\n/* output truncated */\n", truncated: true };
}
