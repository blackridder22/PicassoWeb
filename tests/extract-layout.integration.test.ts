import { afterAll, describe, expect, it } from "vitest";
import { DesignAnalyzer, type LayoutOptions } from "../src/analyzer.js";
import type { LayoutNode } from "../src/types.js";
import { serveFixture } from "./helpers/fixture-server.js";

const browserAvailable = Boolean(process.env.CHROME_EXECUTABLE_PATH);
const analyzer = new DesignAnalyzer();
afterAll(async () => analyzer.close());

function flatten(root: LayoutNode | null): LayoutNode[] {
  return root ? [root, ...(root.children ?? []).flatMap(flatten)] : [];
}

describe.skipIf(!browserAvailable)("extract_layout V2 integration", () => {
  it("uses BFS and reports scroll, clipping, stacking, grid, flex, and collapsed wrappers", async () => {
    const deep = Array.from({ length: 12 }, (_, index) => `<div id="deep-${index}">`).join("") + '<span id="deep-leaf">leaf</span>' + "</div>".repeat(12);
    const siblings = Array.from({ length: 5 }, (_, index) => `<section id="wide-${index}"><div>section ${index}</div></section>`).join("");
    const { baseUrl, server } = await serveFixture({
      "/": `<!doctype html><html><head><style>
        #scroller{height:100px;width:180px;overflow-y:auto} #scroller>div{height:500px}
        #sticky{position:sticky;top:0} #stacked{transform:translateZ(0)}
        #clip{height:50px;overflow:hidden} #clipped{height:120px}
        #hidden{opacity:0} #grid{display:grid;grid-template-columns:repeat(3,100px);gap:8px}
        #span{grid-column:span 2} #flex{display:flex} #flex-child{flex:2}
      </style></head><body>
        <div id="bfs">${deep}${siblings}</div>
        <div id="scroller"><div>long</div></div><div id="sticky">sticky</div><div id="stacked">stacked</div>
        <div id="clip"><div id="clipped">clipped</div></div><div id="hidden">hidden</div>
        <div id="grid"><div id="span">span</div><div>two</div><div>three</div></div>
        <div id="flex"><div id="flex-child">flex</div></div>
        <span id="collapse-wrapper"><span id="collapse-target">target</span></span><div id="plain"></div>
      </body></html>`,
    });
    const base: Omit<LayoutOptions, "rootSelector" | "maxDepth" | "maxNodes"> = {
      url: `${baseUrl}/`, timeoutMs: 15_000, waitUntil: "domcontentloaded", viewport: { width: 900, height: 700 },
      allowPrivateNetwork: true, autoScroll: false, maxScrolls: 5,
    };
    try {
      const bfs = await analyzer.extractLayout({ ...base, rootSelector: "#bfs", maxDepth: 20, maxNodes: 20 });
      const bfsIds = new Set(flatten(bfs.root).map((node) => node.id));
      for (let index = 0; index < 5; index += 1) expect(bfsIds.has(`wide-${index}`)).toBe(true);

      const result = await analyzer.extractLayout({ ...base, rootSelector: "body", maxDepth: 10, maxNodes: 200 });
      const byId = new Map(flatten(result.root).filter((node) => node.id).map((node) => [node.id!, node]));
      expect(byId.get("scroller")).toEqual(expect.objectContaining({ isScrollContainer: true, scroll: expect.objectContaining({ height: expect.any(Number) }) }));
      expect(byId.get("scroller")!.scroll!.height).toBeGreaterThan(byId.get("scroller")!.bounds.height);
      expect(byId.get("sticky")?.positionMode).toBe("sticky");
      expect(byId.get("stacked")?.stackingContext).toBe(true);
      expect(byId.get("clipped")?.visibleRect?.height).toBeLessThan(byId.get("clipped")?.bounds.height ?? 0);
      expect(byId.get("hidden")?.hiddenBy).toBe("opacity");
      expect(byId.get("grid")?.grid?.templateColumns.trim().split(/\s+/)).toHaveLength(3);
      expect(byId.get("span")?.gridArea).toBeTruthy();
      expect(byId.get("flex-child")?.flexItem?.grow).toBe(2);
      expect(byId.get("collapse-target")?.collapsedWrappers).toBeGreaterThanOrEqual(1);
      expect(Object.keys(byId.get("plain")!).sort()).toEqual(["bounds", "id", "styles", "tag"].sort());
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);
});
