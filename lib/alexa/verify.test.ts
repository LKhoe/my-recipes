import { execFileSync } from "node:child_process";
import { sign, type X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isValidCertUrl, isValidChain, parseChain, verifyAlexaRequest } from "@/lib/alexa/verify";

describe("isValidCertUrl", () => {
  it.each([
    "https://s3.amazonaws.com/echo.api/echo-api-cert.pem",
    "https://s3.amazonaws.com:443/echo.api/echo-api-cert.pem",
    "HTTPS://S3.amazonaws.com/echo.api/../echo.api/echo-api-cert.pem",
  ])("accepts %s", (url) => expect(isValidCertUrl(url)).toBe(true));

  it.each([
    "http://s3.amazonaws.com/echo.api/echo-api-cert.pem",
    "https://notamazon.com/echo.api/echo-api-cert.pem",
    "https://s3.amazonaws.com/EcHo.aPi/echo-api-cert.pem",
    "https://s3.amazonaws.com/echo.api/../other/echo-api-cert.pem",
    "https://s3.amazonaws.com:563/echo.api/echo-api-cert.pem",
    "not a url",
  ])("rejects %s", (url) => expect(isValidCertUrl(url)).toBe(false));
});

// echo-api-cert-12.pem as Amazon served it (leaf valid Mar–Dec 2023), against Node's own roots.
describe("isValidChain with Amazon's real chain", () => {
  const amazon = parseChain(readFileSync(path.join(__dirname, "fixtures/amazon-echo-api-cert-12.crt"), "utf8"));
  const then = new Date("2023-06-01T00:00:00Z");

  it("accepts it, though it goes on to a root Node dropped", () => {
    expect(amazon).toHaveLength(4);
    expect(isValidChain(amazon, then)).toBe(true);
  });

  it("rejects it once expired, with a missing link, or when no root is trusted", () => {
    expect(isValidChain(amazon, new Date("2024-06-01T00:00:00Z"))).toBe(false);
    expect(isValidChain([amazon[0], amazon[2]], then)).toBe(false);
    expect(isValidChain([amazon[0]], then)).toBe(false);
    expect(isValidChain(amazon, then, [])).toBe(false);
    expect(isValidChain([], then)).toBe(false);
  });
});

// A throwaway CA and an "echo-api.amazon.com" certificate it signed, made with openssl.
describe("verifyAlexaRequest", () => {
  let dir: string;
  let chain: X509Certificate[];
  let leafKey: string;
  const certUrl = "https://s3.amazonaws.com/echo.api/echo-api-cert-test.pem";
  // A minute ahead: the certificates are made later, in beforeAll, and must already be valid "now".
  const now = new Date(Date.now() + 60_000);
  const bodyAt = (ms: number) =>
    JSON.stringify({ request: { type: "LaunchRequest", timestamp: new Date(ms).toISOString() } });
  const body = bodyAt(now.getTime());

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "alexa-verify-"));
    const f = (name: string) => path.join(dir, name);
    const openssl = (...args: string[]) => execFileSync("openssl", args, { stdio: "pipe" });
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", f("ca.key"), "-out", f("ca.pem"), "-days", "2",
      "-subj", "/CN=Test Root", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign");
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", f("leaf.key"), "-out", f("leaf.csr"), "-subj", "/CN=echo-api.amazon.com");
    writeFileSync(f("ext.cnf"), "subjectAltName=DNS:echo-api.amazon.com\n");
    openssl("x509", "-req", "-in", f("leaf.csr"), "-CA", f("ca.pem"), "-CAkey", f("ca.key"), "-CAcreateserial",
      "-out", f("leaf.pem"), "-days", "1", "-extfile", f("ext.cnf"));
    chain = parseChain(readFileSync(f("leaf.pem"), "utf8") + readFileSync(f("ca.pem"), "utf8"));
    leafKey = readFileSync(f("leaf.key"), "utf8");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const signed = (payload: string) => sign("sha256", Buffer.from(payload), leafKey).toString("base64");
  const run = (
    payload: string,
    headers: Record<string, string> = {},
    options: Parameters<typeof verifyAlexaRequest>[2] = {},
  ) =>
    verifyAlexaRequest(
      payload,
      new Headers({ SignatureCertChainUrl: certUrl, "Signature-256": signed(payload), ...headers }),
      { now, loadChain: async () => chain, trusted: [chain[1]], ...options },
    );

  it("accepts a signed, fresh request", async () => {
    await expect(run(body)).resolves.toBeUndefined();
  });

  it("rejects a tampered body, a wrong signature and missing headers", async () => {
    await expect(run(body.replace("Launch", "Intent"), { "Signature-256": signed(body) })).rejects.toThrow("bad signature");
    await expect(run(body, { "Signature-256": "" })).rejects.toThrow("missing signature");
    await expect(verifyAlexaRequest("{}", new Headers())).rejects.toThrow("certificate URL");
  });

  it("rejects old, future and missing timestamps, even when signed", async () => {
    await expect(run(bodyAt(now.getTime() - 151_000))).rejects.toThrow("timestamp");
    await expect(run(bodyAt(now.getTime() + 151_000))).rejects.toThrow("timestamp");
    await expect(run("{}")).rejects.toThrow("timestamp");
    await expect(run("null")).rejects.toThrow("timestamp");
  });

  it("rejects certificates from elsewhere", async () => {
    await expect(run(body, { SignatureCertChainUrl: "https://example.com/echo.api/cert.pem" })).rejects.toThrow("certificate URL");
    await expect(run(body, {}, { trusted: [] })).rejects.toThrow("untrusted");
    await expect(run(body, {}, { loadChain: async () => [chain[1]] })).rejects.toThrow("untrusted"); // no echo-api SAN
    await expect(run(body, {}, { loadChain: () => Promise.reject(new Error("offline")) })).rejects.toThrow("offline");
  });
});
