import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { DEFAULT_LLM_TIER, LLM_TIERS } from "@/lib/llm-tiers";
import { MAX_BATCH_VIDEOS, queueStepsRefill } from "@/lib/services/import-queue";

const bodySchema = z.object({
  recipeIds: z.array(z.string()).min(1).max(MAX_BATCH_VIDEOS),
  tier: z.enum(LLM_TIERS).default(DEFAULT_LLM_TIER),
});

/**
 * "Buscar modo de preparo": queues the video of each of the user's recipes that has no method, to
 * fill it in. Only the author's own recipes from YouTube are taken, since each one is an LLM call.
 */
export const POST = route({ body: bodySchema, bodyError: "Escolha ao menos uma receita." }, async ({ user, body }) => {
  const queued = await queueStepsRefill(user.id, body.recipeIds, body.tier);
  if (queued === 0) throw new HttpError(400, "Nenhuma receita sua de vídeo do YouTube está sem modo de preparo.");
  return NextResponse.json({ queued }, { status: 201 });
});
