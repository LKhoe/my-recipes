import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { photoStore } from "@/lib/services/photo-store";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; imageId: string }> },
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const { id: recipeId, imageId } = await params;
  if (!(await photoStore.removeRecipePhoto(recipeId, imageId))) {
    return NextResponse.json({ error: "Imagem não encontrada" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
