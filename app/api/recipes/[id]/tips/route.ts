import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { requireRecipe } from "@/lib/services/recipe-access";
import { addTip, listTips } from "@/lib/services/tip";

const bodySchema = z.object({
  body: z.string().min(1).max(1000),
  stepIndex: z.number().int().min(0).nullable().optional(),
});

export const GET = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "view");
  return listTips(params.id);
});

export const POST = route({ body: bodySchema, bodyError: "A dica é obrigatória." }, async ({ user, body, params }) => {
  const { id: recipeId } = await requireRecipe(user, params.id, "personal");
  try {
    const created = await addTip(recipeId, user.id, body.body, body.stepIndex ?? null);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : "Falha ao salvar a dica.");
  }
});
