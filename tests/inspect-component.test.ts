import { describe, expect, it } from "vitest";
import { runInspectComponent, validateInspectOptions, type InspectRemoteOptions } from "../src/tools/inspect-component/run.js";
import type { ToolHost } from "../src/tools/shared/host.js";

const baseOptions: InspectRemoteOptions = {
  url: "https://example.com",
  selector: ".card",
  maxMatches: 5,
  includeStates: true,
  includeMatchedRules: true,
  includeBoxModel: true,
  includePlatformFonts: true,
  timeoutMs: 30_000,
  waitUntil: "domcontentloaded",
  viewport: { width: 1_440, height: 900 },
  allowPrivateNetwork: false,
  autoScroll: false,
  maxScrolls: 20,
};

describe("inspect_component targeting", () => {
  it("accepts exactly one selector, role, or text mode", () => {
    expect(() => validateInspectOptions({ selector: ".card" })).not.toThrow();
    expect(() => validateInspectOptions({ role: "button", roleName: "Sign in" })).not.toThrow();
    expect(() => validateInspectOptions({ text: "Continue" })).not.toThrow();
    expect(() => validateInspectOptions({})).toThrow(/exactly one targeting mode/i);
    expect(() => validateInspectOptions({ selector: ".card", text: "Card" })).toThrow(/exactly one targeting mode/i);
  });

  it("requires roleName to accompany role", () => {
    expect(() => validateInspectOptions({ selector: ".card", roleName: "Card" })).toThrow(/roleName requires role/i);
  });

  it("passes a zero network-idle bonus before doing any page work", async () => {
    let seen: unknown;
    const stop = new Error("stop after acquisition options");
    const host = {
      withSession: async (options: unknown) => {
        seen = options;
        throw stop;
      },
    } as unknown as ToolHost;
    await expect(runInspectComponent(host, baseOptions)).rejects.toBe(stop);
    expect(seen).toEqual(expect.objectContaining({ networkIdleBonusMs: 0 }));
  });
});
