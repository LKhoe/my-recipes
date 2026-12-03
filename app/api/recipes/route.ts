import { NextResponse } from "next/server";
import { route } from "@/lib/api/route";
import { createRecipe, listRecipes } from "@/lib/services/recipe";
import { createRecipeSchema } from "@/lib/validation";

export const GET = route({}, async ({ request }) => {
  const params = request.nextUrl.searchParams;
  return listRecipes({
    q: params.get("q") ?? undefined,
    categoryId: params.get("categoryId") ?? undefined,
    tag: params.get("tag") ?? undefined,
    ingredient: params.get("ingredient") ?? undefined,
  });
});

export const POST = route({ body: createRecipeSchema, bodyError: "Dados da receita inválidos." }, async ({ user, body }) => {
  const { reviewPending, coverUrl, ...input } = body;
  const created = await createRecipe(user.id, input, { reviewPending, coverUrl });
  return NextResponse.json(created, { status: 201 });
});
