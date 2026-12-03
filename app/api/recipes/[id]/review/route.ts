import { HttpError, route } from "@/lib/api/route";
import { markRecipeReviewed } from "@/lib/services/recipe";
import { RECIPE_NOT_FOUND_MESSAGE, requireRecipe } from "@/lib/services/recipe-access";

/** Marks an imported recipe as reviewed. Only its author can. */
export const POST = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "authorOnly", {
    forbiddenMessage: "Receita não encontrada, ou você não é quem a enviou.",
  });
  // Still false if the recipe was deleted in between.
  if (!(await markRecipeReviewed(params.id, user.id))) throw new HttpError(404, RECIPE_NOT_FOUND_MESSAGE);
  return { ok: true };
});
