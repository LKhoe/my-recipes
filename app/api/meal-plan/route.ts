import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { addMealPlanEntry, listMealPlanEntries } from "@/lib/services/meal-plan";
import { requireRecipe } from "@/lib/services/recipe-access";
import { mealSlotEnum } from "@/lib/db/schema";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const GET = route({}, async ({ request }) => {
  const params = request.nextUrl.searchParams;
  const start = dateSchema.safeParse(params.get("start"));
  const end = dateSchema.safeParse(params.get("end"));
  if (!start.success || !end.success) {
    throw new HttpError(400, "start e end (AAAA-MM-DD) são obrigatórios");
  }

  return listMealPlanEntries(start.data, end.data);
});

const bodySchema = z.object({
  date: dateSchema,
  slot: z.enum(mealSlotEnum.enumValues),
  recipeId: z.string(),
});

export const POST = route(
  { body: bodySchema, bodyError: "date, slot e recipeId são obrigatórios" },
  async ({ user, body }) => {
    await requireRecipe(user, body.recipeId, "view");
    const created = await addMealPlanEntry(body.date, body.slot, body.recipeId, user.id);
    return NextResponse.json(created, { status: 201 });
  },
);
