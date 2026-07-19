import { describe, expect, it } from "vitest";
import { assertUrlAllowed, isPrivateIp, parseHttpUrl } from "../src/network.js";

describe("network safeguards", () => {
  it.each(["127.0.0.1", "10.0.0.1", "172.16.10.2", "192.168.1.1", "::1", "fd00::1"])(
    "recognizes %s as private",
    (address) => expect(isPrivateIp(address)).toBe(true),
  );

  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])(
    "recognizes %s as public",
    (address) => expect(isPrivateIp(address)).toBe(false),
  );

  it("rejects non-http protocols and embedded credentials", () => {
    expect(() => parseHttpUrl("file:///etc/passwd")).toThrow("Only http:// and https://");
    expect(() => parseHttpUrl("https://user:pass@example.com")).toThrow("embedded credentials");
  });

  it("blocks localhost before opening a browser", async () => {
    await expect(assertUrlAllowed("http://localhost:3000", false)).rejects.toThrow(
      "blocked by default",
    );
  });

  it("allows trusted localhost when explicitly enabled", async () => {
    await expect(assertUrlAllowed("http://localhost:3000", true)).resolves.toBeInstanceOf(URL);
  });
});
