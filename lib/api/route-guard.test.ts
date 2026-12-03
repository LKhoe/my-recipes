import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// "Every API route checks the session" (DECISIONS.md 2026-10-18), enforced: each exported HTTP
// handler under app/api must be `export const METHOD = route(...)` (lib/api/route.ts), which
// checks auth before the handler runs. Only these stay outside, with their own authentication:
const ALLOWLIST = new Set([
  "alexa/skill/route.ts", // Amazon's request signature + skill id (lib/alexa/verify.ts)
  "auth/[...all]/route.ts", // Better Auth's own handler
]);

const METHODS = "GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS";
const API_DIR = path.resolve(__dirname, "../../app/api");

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return /^route\.(ts|tsx|js)$/.test(entry.name) ? [full] : [];
  });
}

/** The exported HTTP handlers of a route file that aren't `export const METHOD = route(`. */
export function unguardedHandlers(source: string): string[] {
  const bad: string[] = [];
  for (const m of source.matchAll(new RegExp(`export\\s+(?:async\\s+)?function\\s+(${METHODS})\\b`, "g"))) {
    bad.push(`${m[1]} (function)`);
  }
  for (const m of source.matchAll(new RegExp(`export\\s+(?:const|let|var)\\s+(${METHODS})\\s*=\\s*([\\w.]+)`, "g"))) {
    if (m[2] !== "route") bad.push(`${m[1]} (= ${m[2]})`);
  }
  // `export const { GET } = ...`, `export { GET }`, `export { handler as GET }`, `export * from`.
  for (const m of source.matchAll(/export\s+(?:(?:const|let|var)\s+)?\{([^}]*)\}/g)) {
    for (const name of m[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()!)) {
      if (new RegExp(`^(${METHODS})$`).test(name)) bad.push(`${name} (re-export)`);
    }
  }
  if (/export\s+\*\s+from/.test(source)) bad.push("export * (re-export)");
  return bad;
}

describe("API route guard", () => {
  const files = routeFiles(API_DIR);

  it("finds the route files", () => {
    expect(files.length).toBeGreaterThan(30);
  });

  it("builds every exported HTTP handler with route(), except the allowlist", () => {
    const offenders = files.flatMap((file) => {
      const rel = path.relative(API_DIR, file).split(path.sep).join("/");
      if (ALLOWLIST.has(rel)) return [];
      return unguardedHandlers(readFileSync(file, "utf8")).map((h) => `app/api/${rel}: ${h}`);
    });
    expect(offenders).toEqual([]);
  });

  it("keeps the allowlist pointing at real files", () => {
    const rels = new Set(files.map((f) => path.relative(API_DIR, f).split(path.sep).join("/")));
    for (const allowed of ALLOWLIST) expect(rels).toContain(allowed);
  });

  it("catches each way of exporting a handler around route()", () => {
    expect(unguardedHandlers("export async function GET() {}")).toEqual(["GET (function)"]);
    expect(unguardedHandlers("export function POST(req) {}")).toEqual(["POST (function)"]);
    expect(unguardedHandlers("export const PATCH = async () => {}")).toEqual(["PATCH (= async)"]);
    expect(unguardedHandlers("export const PUT = handler;")).toEqual(["PUT (= handler)"]);
    expect(unguardedHandlers("export const { GET, POST } = toNextJsHandler(auth);")).toEqual([
      "GET (re-export)",
      "POST (re-export)",
    ]);
    expect(unguardedHandlers("export { handler as DELETE };")).toEqual(["DELETE (re-export)"]);
    expect(unguardedHandlers("export const GET = route({}, () => null);\nexport const maxDuration = 60;")).toEqual([]);
  });
});
