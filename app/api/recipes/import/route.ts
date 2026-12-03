import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, readJson, route } from "@/lib/api/route";
import { checkImportRateLimit } from "@/lib/rate-limit";
import { importRecipeFromUrl } from "@/lib/services/import";
import { DEFAULT_LLM_TIER, LLM_TIERS } from "@/lib/llm-tiers";
import { isYouTubePlaylistPage } from "@/lib/youtube-utils";

// LLM extraction can take 30-60s (SPEC §4.6 operational constraints).
export const maxDuration = 60;

const bodySchema = z.object({ url: z.string().url(), tier: z.enum(LLM_TIERS).default(DEFAULT_LLM_TIER) });

// PageFetchError → 422 and LLMExtractionError → 502 come from route()'s error map.
export const POST = route({ errorMessage: "A importação falhou inesperadamente." }, async ({ user, request }) => {
  const rateLimit = checkImportRateLimit(user.id);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Muitas importações. Tente novamente mais tarde." },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } },
    );
  }

  // Read after the rate limit, as before (so the body isn't in route()'s options).
  const body = await readJson(request, bodySchema, "Uma URL válida é obrigatória.");
  // A playlist goes through the picker and the import queue (/api/import-batches), not here.
  if (isYouTubePlaylistPage(body.url)) {
    throw new HttpError(400, "Esse link é de uma playlist: escolha os vídeos para importar.");
  }

  return importRecipeFromUrl(body.url, { tier: body.tier });
});
