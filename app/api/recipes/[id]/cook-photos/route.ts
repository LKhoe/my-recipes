import { NextResponse } from "next/server";
import { HttpError, route } from "@/lib/api/route";
import { listCookPhotos } from "@/lib/services/cook-photo";
import { photoStore } from "@/lib/services/photo-store";
import { requireRecipe } from "@/lib/services/recipe-access";

export const GET = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "view");
  return listCookPhotos(params.id);
});

export const POST = route({ errorMessage: "Falha ao enviar a foto." }, async ({ user, params, request }) => {
  const { id: recipeId } = await requireRecipe(user, params.id, "personal");

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!file || !(file instanceof File)) throw new HttpError(400, "Nenhum arquivo fornecido.");

  const created = await photoStore.addCookPhoto(recipeId, user.id, {
    file: Buffer.from(await file.arrayBuffer()),
    mimeType: file.type,
  });
  return NextResponse.json(created, { status: 201 });
});
