import { HttpError, route } from "@/lib/api/route";
import { getRecipeById, softDeleteRecipe, updateRecipe } from "@/lib/services/recipe";
import { RECIPE_NOT_FOUND_MESSAGE, requireRecipe } from "@/lib/services/recipe-access";
import { updateRecipeSchema } from "@/lib/validation";

export const GET = route({}, async ({ params }) => {
  // getRecipeById already skips deleted recipes; the detail is the answer, so no second lookup.
  const recipeDetail = await getRecipeById(params.id);
  if (!recipeDetail) throw new HttpError(404, RECIPE_NOT_FOUND_MESSAGE);
  return recipeDetail;
});

export const PATCH = route(
  { body: updateRecipeSchema, bodyError: "Dados da receita inválidos." },
  async ({ user, body, params }) => {
    const { markReviewed, ...input } = body;
    // Any member can edit a recipe, but only its author can sign off on an imported one.
    await requireRecipe(user, params.id, markReviewed ? "authorOnly" : "edit", {
      forbiddenMessage: "Só quem enviou a receita pode marcá-la como revisada.",
    });
    await updateRecipe(params.id, input, { markReviewed });
    return { ok: true };
  },
);

export const DELETE = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "authorOnly", {
    forbiddenMessage: "Receita não encontrada, ou você não é o autor dela.",
  });
  // Still false if the recipe was deleted in between.
  if (!(await softDeleteRecipe(params.id, user.id))) throw new HttpError(404, RECIPE_NOT_FOUND_MESSAGE);
  return { ok: true };
});
