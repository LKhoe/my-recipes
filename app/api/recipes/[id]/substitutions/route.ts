import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { checkSubstitutionRateLimit } from "@/lib/rate-limit";
import { LLMExtractionError, LLMLimitError } from "@/lib/services/llm";
import { requireRecipe } from "@/lib/services/recipe-access";
import { suggestSubstitutes } from "@/lib/services/substitution";

const bodySchema = z.object({
  ingredientName: z.string().trim().min(1).max(200),
});

export const POST = route({ body: bodySchema, bodyError: "ingredientName é obrigatório" }, async ({ user, body, params }) => {
  const rateLimit = checkSubstitutionRateLimit(user.id);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Muitos pedidos de substituição. Tente de novo daqui a pouco." },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } },
    );
  }

  const { id: recipeId } = await requireRecipe(user, params.id, "view");
  try {
    const result = await suggestSubstitutes(recipeId, body.ingredientName);
    if (!result) throw new HttpError(404, "Receita não encontrada.");
    return result;
  } catch (err) {
    // This feature words the AI's failures its own way (not the import's).
    if (err instanceof LLMLimitError) throw new HttpError(429, `Não deu para buscar substitutos: ${err.message}`);
    if (err instanceof LLMExtractionError) throw new HttpError(502, "A IA não respondeu agora. Tente de novo.");
    throw err;
  }
});
