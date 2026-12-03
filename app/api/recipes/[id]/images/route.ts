import { HttpError, route } from "@/lib/api/route";
import { photoStore } from "@/lib/services/photo-store";
import { requireRecipe } from "@/lib/services/recipe-access";

export const POST = route({ errorMessage: "Falha ao enviar a imagem." }, async ({ user, params, request }) => {
  const { id: recipeId } = await requireRecipe(user, params.id, "edit");

  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    // Used right after an import (SPEC §4.6) to grab the source page/video's photo
    // automatically, without a manual upload step. The store decides whether the URL is kept
    // (YouTube's thumbnail CDN) or downloaded and re-hosted.
    const { imageUrl } = await request.json();
    if (typeof imageUrl !== "string") throw new HttpError(400, "imageUrl é obrigatório.");
    return photoStore.addRecipePhoto(recipeId, { url: imageUrl });
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!file || !(file instanceof File)) throw new HttpError(400, "Nenhum arquivo fornecido.");
  return photoStore.addRecipePhoto(recipeId, {
    file: Buffer.from(await file.arrayBuffer()),
    mimeType: file.type,
  });
});
