import { z } from "zod";
import { route } from "@/lib/api/route";
import { clearUserRating, getUserRating, setUserRating } from "@/lib/services/rating";
import { requireRecipe } from "@/lib/services/recipe-access";

const bodySchema = z.object({ score: z.number().int().min(1).max(5).nullable() });

export const GET = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "personal");
  return { score: await getUserRating(user.id, params.id) };
});

export const PUT = route(
  { body: bodySchema, bodyError: "score deve ser um número inteiro de 1 a 5, ou null" },
  async ({ user, body, params }) => {
    await requireRecipe(user, params.id, "personal");
    if (body.score === null) {
      await clearUserRating(user.id, params.id);
    } else {
      await setUserRating(user.id, params.id, body.score);
    }
    return { ok: true };
  },
);
