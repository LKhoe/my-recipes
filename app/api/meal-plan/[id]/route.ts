import { z } from "zod";
import { route } from "@/lib/api/route";
import { getMealPlanEntryRecipeId, moveMealPlanEntry, removeMealPlanEntry } from "@/lib/services/meal-plan";
import { requireRecipe } from "@/lib/services/recipe-access";
import { mealSlotEnum } from "@/lib/db/schema";

const bodySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot: z.enum(mealSlotEnum.enumValues),
});

export const PATCH = route(
  { body: bodySchema, bodyError: "date e slot são obrigatórios" },
  async ({ user, body, params }) => {
    // A deleted recipe's entry can't be moved (404); a missing entry is a no-op, as before.
    const recipeId = await getMealPlanEntryRecipeId(params.id);
    if (recipeId) await requireRecipe(user, recipeId, "view");

    await moveMealPlanEntry(params.id, body.date, body.slot);
    return { ok: true };
  },
);

export const DELETE = route({}, async ({ params }) => {
  await removeMealPlanEntry(params.id);
  return { ok: true };
});
