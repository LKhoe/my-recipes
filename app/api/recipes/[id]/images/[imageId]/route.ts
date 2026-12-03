import { HttpError, route } from "@/lib/api/route";
import { photoStore } from "@/lib/services/photo-store";
import { requireRecipe } from "@/lib/services/recipe-access";

// Any member may remove any recipe photo (recipe photos have no uploader).
export const DELETE = route({}, async ({ user, params }) => {
  const { id: recipeId } = await requireRecipe(user, params.id, "edit");
  if (!(await photoStore.removeRecipePhoto(recipeId, params.imageId))) {
    throw new HttpError(404, "Imagem não encontrada");
  }
  return { ok: true };
});
