import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ImageValidationError, YouTubePlaylistError } from "@/lib/errors";
import { PageFetchError } from "@/lib/services/html-fetch";
import { LLMExtractionError, LLMLimitError } from "@/lib/services/llm";
import { RecipeAccessError } from "@/lib/services/recipe-access";

const getSession = vi.fn();
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: (...args: unknown[]) => getSession(...args) } } }));

const { HttpError, route } = await import("./route");

const member = { id: "user-1", name: "Ana", email: "ana@example.com" };

function call(
  handler: ReturnType<typeof route>,
  init: { method?: string; body?: string; headers?: Record<string, string>; params?: object } = {},
) {
  const request = new NextRequest("http://localhost/api/test", {
    method: init.method ?? "POST",
    body: init.body,
    headers: init.headers,
  });
  return handler(request, { params: Promise.resolve(init.params ?? {}) });
}

async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  getSession.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("route(): member auth", () => {
  it("answers 401 without a session and never runs the handler", async () => {
    getSession.mockResolvedValue(null);
    const handler = vi.fn();
    expect(await json(await call(route({}, handler)))).toEqual({ status: 401, body: { error: "Não autorizado" } });
    expect(handler).not.toHaveBeenCalled();
  });

  it("passes the user and params, and serializes returned data as JSON 200", async () => {
    getSession.mockResolvedValue({ user: member });
    const GET = route({}, ({ user, params }) => ({ who: user.id, id: params.id }));
    expect(await json(await call(GET, { method: "GET", params: { id: "r1" } }))).toEqual({
      status: 200,
      body: { who: "user-1", id: "r1" },
    });
  });

  it("passes a returned Response through (201, headers)", async () => {
    getSession.mockResolvedValue({ user: member });
    const POST = route({}, () => NextResponse.json({ ok: true }, { status: 201, headers: { "X-Test": "1" } }));
    const res = await call(POST);
    expect(res.status).toBe(201);
    expect(res.headers.get("X-Test")).toBe("1");
  });
});

describe("route(): body", () => {
  const schema = z.object({ name: z.string().min(1) });
  beforeEach(() => getSession.mockResolvedValue({ user: member }));

  it("hands the parsed body to the handler", async () => {
    const POST = route({ body: schema }, ({ body }) => ({ got: body.name }));
    expect(await json(await call(POST, { body: JSON.stringify({ name: "bolo" }) }))).toEqual({
      status: 200,
      body: { got: "bolo" },
    });
  });

  it.each([
    ["invalid JSON", "{nope"],
    ["a schema failure", JSON.stringify({ name: "" })],
    ["no body", undefined],
  ])("answers 400 with the route's message on %s", async (_, body) => {
    const handler = vi.fn();
    const POST = route({ body: schema, bodyError: "name é obrigatório" }, handler);
    expect(await json(await call(POST, { body }))).toEqual({ status: 400, body: { error: "name é obrigatório" } });
    expect(handler).not.toHaveBeenCalled();
  });

  it("checks the session before the body", async () => {
    getSession.mockResolvedValue(null);
    const POST = route({ body: schema }, vi.fn());
    expect((await call(POST, { body: "{nope" })).status).toBe(401);
  });
});

describe("route(): error map", () => {
  beforeEach(() => getSession.mockResolvedValue({ user: member }));

  it.each([
    [new HttpError(404, "Playlist não encontrada."), 404, "Playlist não encontrada."],
    [new RecipeAccessError("notFound", "Receita não encontrada"), 404, "Receita não encontrada"],
    [new RecipeAccessError("forbidden", "Só quem enviou a receita pode."), 403, "Só quem enviou a receita pode."],
    [new ImageValidationError("A imagem excede o limite."), 400, "A imagem excede o limite."],
    [new PageFetchError("A página não respondeu."), 422, "A página não respondeu."],
    [new YouTubePlaylistError("Playlist privada."), 422, "Playlist privada."],
    [new LLMExtractionError("sem JSON"), 502, "Não foi possível extrair uma receita: sem JSON"],
    [new LLMLimitError("o limite de uso da IA foi atingido."), 502, "Não foi possível extrair uma receita: o limite de uso da IA foi atingido."],
  ])("maps %o", async (err, status, message) => {
    const POST = route({}, () => {
      throw err;
    });
    expect(await json(await call(POST))).toEqual({ status, body: { error: message } });
  });

  it("answers anything else with a generic 500 (or the route's message) and logs it", async () => {
    const boom = new Error("connection refused");
    const fail = () => Promise.reject(boom);
    expect(await json(await call(route({}, fail)))).toEqual({ status: 500, body: { error: "Erro interno." } });
    expect(await json(await call(route({ errorMessage: "Falha ao enviar a foto." }, fail)))).toEqual({
      status: 500,
      body: { error: "Falha ao enviar a foto." },
    });
    expect(console.error).toHaveBeenCalledWith("[api] POST /api/test failed:", boom);
  });
});

describe("route(): public", () => {
  it("runs without a session, with no user, and looks the session up only when asked", async () => {
    getSession.mockResolvedValue(null);
    const GET = route({ auth: "public" }, ({ user }) => ({ user }));
    expect(await json(await call(GET, { method: "GET" }))).toEqual({ status: 200, body: { user: null } });
    expect(getSession).not.toHaveBeenCalled();
  });

  it("signedIn() tells whether the caller has a session", async () => {
    const GET = route({ auth: "public" }, async ({ signedIn }) => ({ signedIn: await signedIn() }));
    getSession.mockResolvedValueOnce({ user: member });
    expect((await json(await call(GET, { method: "GET" }))).body).toEqual({ signedIn: true });
    getSession.mockResolvedValueOnce(null);
    expect((await json(await call(GET, { method: "GET" }))).body).toEqual({ signedIn: false });
  });
});

describe("route(): alexaToken", () => {
  beforeEach(() => vi.stubEnv("ALEXA_API_TOKEN", "secret-token"));
  const POST = route({ auth: "alexaToken" }, () => ({ ok: true }));

  it("accepts the bearer token without a session", async () => {
    const res = await call(POST, { headers: { authorization: "Bearer secret-token" } });
    expect(await json(res)).toEqual({ status: 200, body: { ok: true } });
    expect(getSession).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([{}, { authorization: "Bearer wrong" }])("answers 401 to %o", async (headers) => {
    expect(await json(await call(POST, { headers }))).toEqual({ status: 401, body: { error: "Não autorizado" } });
  });

  it("refuses everything when no token is configured", async () => {
    vi.stubEnv("ALEXA_API_TOKEN", "");
    expect((await call(POST, { headers: { authorization: "Bearer " } })).status).toBe(401);
  });
});
