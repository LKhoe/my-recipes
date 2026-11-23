import { describe, expect, it } from "vitest";
import { buildCsp, newNonce } from "./csp";

describe("buildCsp", () => {
  it("puts the nonce in script-src and forbids plugins, framing and base changes", () => {
    const csp = buildCsp("abc", false);
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  it("allows eval only in dev", () => {
    expect(buildCsp("abc", true)).toContain("'unsafe-eval'");
  });

  it("makes a different nonce every time", () => {
    expect(newNonce()).not.toBe(newNonce());
  });
});
