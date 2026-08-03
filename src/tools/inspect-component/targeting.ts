import type { FrameLocator, Locator, Page } from "playwright";

export interface TargetingInput {
  selector?: string | undefined;
  role?: string | undefined;
  roleName?: string | undefined;
  text?: string | undefined;
  frameSelector?: string | undefined;
}

export type TargetingMode = "selector" | "role" | "text";

export function targetingMode(input: TargetingInput): TargetingMode | null {
  if (input.selector) return "selector";
  if (input.role) return "role";
  if (input.text) return "text";
  return null;
}

export function targetingModeCount(input: TargetingInput): number {
  return [input.selector, input.role, input.text].filter((value) => typeof value === "string" && value.length > 0).length;
}

export function buildTargetLocator(page: Page, input: TargetingInput): Locator {
  const root: Page | FrameLocator = input.frameSelector ? page.frameLocator(input.frameSelector) : page;
  if (input.selector) return root.locator(input.selector);
  if (input.role) {
    return root.getByRole(input.role as Parameters<Page["getByRole"]>[0], input.roleName ? { name: input.roleName } : undefined);
  }
  return root.getByText(input.text!);
}
