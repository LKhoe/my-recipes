import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/api/route";
import { generateShoppingList } from "@/lib/services/shopping-list";

const bodySchema = z.object({ recipeIds: z.array(z.string()).min(1) });

export const POST = route({ body: bodySchema, bodyError: "recipeIds is required" }, async ({ user, body }) =>
  NextResponse.json(await generateShoppingList(user.id, body.recipeIds), { status: 201 }),
);
