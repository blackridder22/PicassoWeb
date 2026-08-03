import { afterAll, describe, expect, it } from "vitest";
import { DesignAnalyzer, type InspectRemoteOptions } from "../src/analyzer.js";
import { serveFixture } from "./helpers/fixture-server.js";

const browserAvailable = Boolean(process.env.CHROME_EXECUTABLE_PATH);
const analyzer = new DesignAnalyzer();

afterAll(async () => analyzer.close());

describe.skipIf(!browserAvailable)("inspect_component V2 integration", () => {
  it("targets shadow, role, and frame content and returns a full element x-ray", async () => {
    const { baseUrl, server } = await serveFixture({
      "/": `<!doctype html><html><head><link rel="stylesheet" href="/fixture.css"></head><body>
        <article class="card"><span class="icon">★</span><button aria-label="Sign in">Enter</button></article>
        <div id="shadow-host"></div>
        <iframe id="demo-frame" src="/frame"></iframe>
        <script>document.querySelector('#shadow-host').attachShadow({mode:'open'}).innerHTML='<span class="inner-badge">Shadow badge</span>';</script>
      </body></html>`,
      "/frame": `<!doctype html><html><body><button class="frame-target">Frame action</button></body></html>`,
      "/fixture.css": `:root { --brand: rgb(20, 80, 180); }
        body { font-family: Arial, sans-serif; }
        .card { color: var(--brand); padding: 24px; border: 3px solid currentColor; }
        .card .icon { color: rgb(0, 0, 0); }
        .card:hover .icon { color: rgb(255, 0, 0); }
        button { font: inherit; }`,
    });
    const base: Omit<InspectRemoteOptions, "selector" | "role" | "roleName" | "text" | "frameSelector"> = {
      url: `${baseUrl}/`,
      maxMatches: 5,
      includeStates: true,
      includeMatchedRules: true,
      includeBoxModel: true,
      includePlatformFonts: true,
      timeoutMs: 15_000,
      waitUntil: "domcontentloaded",
      viewport: { width: 900, height: 700 },
      allowPrivateNetwork: true,
      autoScroll: false,
      maxScrolls: 5,
    };
    try {
      const card = await analyzer.inspectComponent({ ...base, selector: ".card" });
      expect(card.elements).toHaveLength(1);
      const element = card.elements[0]!;
      expect(Object.keys(card)).toEqual(expect.arrayContaining(["metadata", "selector", "matches", "elements", "warnings"]));
      expect(Object.keys(element)).toEqual(expect.arrayContaining([
        "selector", "tagName", "text", "attributes", "bounds", "computedStyles", "pseudoElements", "childStructure", "outerHtml",
      ]));
      expect(element.matchedRules).toEqual(expect.arrayContaining([
        expect.objectContaining({ selector: ".card", stylesheetUrl: expect.stringContaining("/fixture.css") }),
      ]));
      expect(element.customProperties?.["--brand"]).toBe("rgb(20, 80, 180)");
      expect(element.boxModel?.padding.width).toBeGreaterThanOrEqual(element.boxModel?.content.width ?? Infinity);
      expect(element.platformFonts?.length).toBeGreaterThan(0);
      expect(element.states?.hoverDescendants).toEqual(expect.arrayContaining([
        expect.objectContaining({ selector: expect.stringContaining(".icon"), changed: expect.objectContaining({ color: "rgb(255, 0, 0)" }) }),
      ]));

      const byRole = await analyzer.inspectComponent({ ...base, role: "button", roleName: "Sign in", includeStates: false });
      expect(byRole.matches).toBe(1);
      expect(byRole.elements[0]?.tagName).toBe("button");

      const byText = await analyzer.inspectComponent({ ...base, text: "Enter", includeStates: false });
      expect(byText.elements[0]?.tagName).toBe("button");
      expect(byText.elements[0]?.targeting).toEqual({ mode: "text" });

      const shadow = await analyzer.inspectComponent({ ...base, selector: ".inner-badge", includeStates: false });
      expect(shadow.elements[0]?.text).toBe("Shadow badge");

      const frame = await analyzer.inspectComponent({ ...base, selector: ".frame-target", frameSelector: "#demo-frame", includeStates: false });
      expect(frame.elements[0]?.text).toBe("Frame action");
      expect(frame.elements[0]?.targeting).toEqual({ mode: "selector", frame: "#demo-frame" });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);
});
