import { HttpError, route } from "@/lib/api/route";
import { requireRecipe } from "@/lib/services/recipe-access";
import { deleteTip } from "@/lib/services/tip";

export const DELETE = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "personal");
  // Only the tip's author can delete it (deleteTip filters by user).
  if (!(await deleteTip(params.tipId, user.id))) {
    throw new HttpError(403, "Dica não encontrada, ou você não é quem a escreveu.");
  }
  return { ok: true };
});
