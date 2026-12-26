// Amazon's own checks for a skill hosted as a web service: the Signature-256 header against the
// certificate chain Amazon points to, and a recent request timestamp (replay window).
// https://developer.amazon.com/docs/custom-skills/host-a-custom-skill-as-a-web-service.html
// Same rules as sports-cal and brain-gym. Not ask-sdk-express-adapter's verifier: it wants the
// whole chain trusted, and Amazon's ends at a root Node no longer ships (see isValidChain).
import { verify as verifySignature, X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";

const MAX_SKEW_MS = 150_000;
const ALEXA_SAN = "echo-api.amazon.com";

/**
 * Local testing only: `ALEXA_SKIP_VERIFICATION=1` lets hand-made request envelopes through with
 * curl. Never honored in production, where every request must be signed by Amazon.
 */
export function verificationDisabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ALEXA_SKIP_VERIFICATION === "1";
}

/** The SignatureCertChainUrl header must point at Amazon's bucket: https, s3.amazonaws.com, /echo.api/. */
export function isValidCertUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw); // normalizes the scheme/host case and resolves "/../" in the path
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.hostname === "s3.amazonaws.com" &&
    url.port === "" && // the URL parser drops an explicit :443
    url.pathname.startsWith("/echo.api/")
  );
}

export function parseChain(pem: string): X509Certificate[] {
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  return blocks.map((block) => new X509Certificate(block));
}

let roots: X509Certificate[] | null = null;
const systemRoots = () => (roots ??= rootCertificates.map((pem) => new X509Certificate(pem)));

/**
 * The leaf names echo-api.amazon.com, and following the chain (each certificate valid now and signed
 * by the next) reaches a trusted root. It stops at the first trusted certificate: Amazon's chain
 * goes on past Amazon Root CA 1 with cross-signed copies of its roots, up to Starfield Class 2,
 * which Node no longer trusts.
 */
export function isValidChain(chain: X509Certificate[], now: Date, trusted: X509Certificate[] = systemRoots()): boolean {
  if (chain.length === 0) return false;
  const names = (chain[0].subjectAltName ?? "").split(",").map((name) => name.trim());
  if (!names.includes(`DNS:${ALEXA_SAN}`)) return false;

  const inDate = (cert: X509Certificate) => new Date(cert.validFrom) <= now && now <= new Date(cert.validTo);
  const signs = (child: X509Certificate, parent: X509Certificate) =>
    child.checkIssued(parent) && child.verify(parent.publicKey);
  // A root itself (a cross-signed copy has the same subject and key), or signed by one.
  const isTrusted = (cert: X509Certificate) =>
    trusted.some(
      (root) =>
        inDate(root) &&
        ((root.subject === cert.subject && root.publicKey.equals(cert.publicKey)) || signs(cert, root)),
    );

  for (let i = 0; i < chain.length; i++) {
    if (!inDate(chain[i])) return false;
    if (i > 0 && !signs(chain[i - 1], chain[i])) return false;
    if (isTrusted(chain[i])) return true;
  }
  return false;
}

// Amazon signs many requests with the same certificate; the chain is still checked on every one.
const chainCache = new Map<string, X509Certificate[]>();

async function fetchChain(url: string): Promise<X509Certificate[]> {
  const cached = chainCache.get(url);
  if (cached) return cached;
  // Alexa gives up after 8 s; S3 answers in milliseconds.
  const res = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "error" });
  if (!res.ok) throw new Error(`certificate chain download failed (${res.status})`);
  return parseChain(await res.text());
}

type VerifyOptions = {
  now?: Date;
  /** For tests: skip the network and the system trust store. */
  loadChain?: (url: string) => Promise<X509Certificate[]>;
  trusted?: X509Certificate[];
};

/** Throws when the request didn't come from Alexa. `body` must be the raw, unparsed body. */
export async function verifyAlexaRequest(
  body: string,
  headers: Headers,
  { now = new Date(), loadChain = fetchChain, trusted }: VerifyOptions = {},
): Promise<void> {
  if (verificationDisabled()) return;

  const certUrl = headers.get("signaturecertchainurl");
  if (!certUrl || !isValidCertUrl(certUrl)) throw new Error("missing or invalid certificate URL");
  const signature = headers.get("signature-256");
  if (!signature) throw new Error("missing signature");

  const chain = await loadChain(certUrl);
  if (!isValidChain(chain, now, trusted)) throw new Error("untrusted certificate chain");
  chainCache.set(certUrl, chain); // only trusted chains, so a made-up URL can't fill the cache
  if (!verifySignature("RSA-SHA256", Buffer.from(body), chain[0].publicKey, Buffer.from(signature, "base64"))) {
    throw new Error("bad signature");
  }

  const envelope = JSON.parse(body) as { request?: { timestamp?: string } } | null;
  const sent = Date.parse(envelope?.request?.timestamp ?? "");
  if (!Number.isFinite(sent) || Math.abs(now.getTime() - sent) > MAX_SKEW_MS) {
    throw new Error("stale or missing timestamp");
  }
}
