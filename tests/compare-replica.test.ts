import { describe, expect, it } from "vitest";
import { validateCompareSources } from "../src/tools/compare-replica/run.js";

describe("compare_replica source validation", () => {
  it("preserves the exactly-one replica source contract", () => {
    expect(() => validateCompareSources({ selfCheck: false })).toThrow(/exactly one of replicaUrl or replicaPath/i);
    expect(() => validateCompareSources({ selfCheck: false, replicaUrl: "https://example.com", replicaPath: "/tmp/a.html" })).toThrow(/exactly one/i);
    expect(() => validateCompareSources({ selfCheck: false, replicaUrl: "https://example.com" })).not.toThrow();
  });

  it("makes selfCheck mutually exclusive with replica sources", () => {
    expect(() => validateCompareSources({ selfCheck: true })).not.toThrow();
    expect(() => validateCompareSources({ selfCheck: true, replicaUrl: "https://example.com" })).toThrow(/cannot be combined/i);
  });
});
