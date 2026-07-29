import { describe, expect, it } from "vitest";
import { fileNameFor } from "../src/assets.js";

describe("asset filename generation", () => {
  it("keeps the original basename and extension with a short URL hash", () => {
    const name = fileNameFor("https://cdn.example.com/img/hero.png?v=2", "image/png", new Set());
    expect(name).toMatch(/^hero-[0-9a-f]{8}\.png$/);
  });

  it("infers the extension from content-type when the URL has none", () => {
    const name = fileNameFor("https://cdn.example.com/logo", "image/svg+xml", new Set());
    expect(name).toMatch(/^logo-[0-9a-f]{8}\.svg$/);
  });

  it("avoids collisions for identical basenames from different URLs", () => {
    const taken = new Set<string>();
    const first = fileNameFor("https://a.example.com/icon.svg", "image/svg+xml", taken);
    const second = fileNameFor("https://b.example.com/icon.svg", "image/svg+xml", taken);
    expect(first).not.toBe(second);
    expect(taken.size).toBe(2);
  });

  it("sanitizes unsafe characters in the basename", () => {
    const name = fileNameFor("https://x.example.com/a%20b%20c.jpg", "image/jpeg", new Set());
    expect(name).toMatch(/^a_b_c-[0-9a-f]{8}\.jpg$/);
  });
});
