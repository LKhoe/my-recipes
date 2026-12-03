import { NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import { auth } from "@/lib/auth";
import { ImageValidationError, YouTubePlaylistError } from "@/lib/errors";
import { isAuthorizedAlexaRequest } from "@/lib/services/alexa-auth";
import { PageFetchError } from "@/lib/services/html-fetch";
import { LLMExtractionError } from "@/lib/services/llm";
import { RecipeAccessError } from "@/lib/services/recipe-access";

/**
 * Every API route handler is built with `route()` (enforced by route-guard.test.ts), so each one
 * checks who's calling, reads its body the same way and maps errors through one table:
 *
 *   export const POST = route({ body: schema, bodyError: "..." }, async ({ user, body, params }) => ...);
 *
 * Auth: `member` (default) needs a signed-in user, else 401; `public` lets anyone in (`signedIn()`
 * tells whether there's a session, looked up only when asked); `alexaToken` needs the Alexa
 * skill's bearer token (`ALEXA_API_TOKEN`). The handler returns data (→ JSON 200) or a Response
 * (201, streams, custom headers); throwing `HttpError` answers `{ error }` with its status.
 */

type Session = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;
export type Member = Session["user"];

export type AuthMode = "member" | "public" | "alexaToken";

export type RouteOptions<A extends AuthMode, S extends z.ZodType | undefined> = {
  auth?: A;
  /** JSON body schema; invalid JSON or a schema failure → 400 `{ error: bodyError }`. */
  body?: S;
  bodyError?: string;
  /** The 500 message for an unexpected error. */
  errorMessage?: string;
};

export type RouteContext<A extends AuthMode, S extends z.ZodType | undefined> = {
  user: A extends "member" ? Member : null;
  body: S extends z.ZodType ? z.output<S> : undefined;
  params: Record<string, string>;
  request: NextRequest;
  /** Whether the request carries a valid session (looked up lazily; `true` for members). */
  signedIn: () => Promise<boolean>;
};

/** An answer the handler chooses: `{ error: message }` with `status`. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const UNAUTHORIZED = "Não autorizado";
const DEFAULT_BODY_ERROR = "Corpo da requisição inválido";
const DEFAULT_ERROR = "Erro interno.";

/** Reads a JSON body against `schema`; invalid JSON or data → `HttpError(400, message)`. */
export async function readJson<S extends z.ZodType>(
  request: Request,
  schema: S,
  message = DEFAULT_BODY_ERROR,
): Promise<z.output<S>> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

const error = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/** The one error table: known errors → their status; anything else → 500, logged. */
export function errorResponse(err: unknown, label: string, fallbackMessage = DEFAULT_ERROR): Response {
  if (err instanceof HttpError) return error(err.message, err.status);
  if (err instanceof RecipeAccessError) return error(err.message, err.reason === "notFound" ? 404 : 403);
  if (err instanceof ImageValidationError) return error(err.message, 400);
  if (err instanceof PageFetchError) return error(err.message, 422);
  if (err instanceof YouTubePlaylistError) return error(err.message, 422);
  if (err instanceof LLMExtractionError) {
    // LLMLimitError included: its message says the AI's limit was reached.
    console.error(`[api] ${label}: LLM extraction failed:`, err.message);
    return error(`Não foi possível extrair uma receita: ${err.message}`, 502);
  }
  // The error itself, never the request: headers and bodies can carry tokens.
  console.error(`[api] ${label} failed:`, err);
  return error(fallbackMessage, 500);
}

type Handler<A extends AuthMode, S extends z.ZodType | undefined> = (
  ctx: RouteContext<A, S>,
) => Promise<unknown> | unknown;

// Next passes `{ params: Promise<...> }`; `object` accepts every segment shape, catch-alls included.
type NextHandler = (request: NextRequest, context?: { params: Promise<object> }) => Promise<Response>;

export function route<S extends z.ZodType | undefined = undefined, A extends AuthMode = "member">(
  options: RouteOptions<A, S>,
  handler: Handler<A, S>,
): NextHandler {
  const mode: AuthMode = options.auth ?? "member";

  const wrapped: NextHandler = async (request, context) => {
    const label = `${request.method} ${request.nextUrl?.pathname ?? ""}`;
    try {
      let user: Member | null = null;
      let signedIn: () => Promise<boolean>;
      if (mode === "member") {
        const session = await auth.api.getSession({ headers: request.headers });
        if (!session?.user) return error(UNAUTHORIZED, 401);
        user = session.user;
        signedIn = async () => true;
      } else {
        if (mode === "alexaToken" && !isAuthorizedAlexaRequest(request)) return error(UNAUTHORIZED, 401);
        let lookup: Promise<boolean> | undefined;
        signedIn = () =>
          (lookup ??= auth.api.getSession({ headers: request.headers }).then((s) => Boolean(s?.user)));
      }

      const body = options.body ? await readJson(request, options.body, options.bodyError) : undefined;
      const params = ((await context?.params) ?? {}) as Record<string, string>;

      const result = await handler({ user, body, params, request, signedIn } as RouteContext<A, S>);
      return result instanceof Response ? result : NextResponse.json(result ?? null);
    } catch (err) {
      return errorResponse(err, label, options.errorMessage);
    }
  };
  return wrapped;
}
