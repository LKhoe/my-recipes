import { HttpError, route } from "@/lib/api/route";
import { photoStore } from "@/lib/services/photo-store";
import { requireRecipe } from "@/lib/services/recipe-access";

export const DELETE = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "personal");
  // Only the photo's uploader can remove it (the store filters by user).
  if (!(await photoStore.removeCookPhoto(params.photoId, user.id))) {
    throw new HttpError(403, "Foto não encontrada, ou você não é quem a enviou.");
  }
  return { ok: true };
});
