import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { addCustomShoppingListItem, getLatestShoppingList } from "@/lib/services/shopping-list";

const bodySchema = z.object({
  name: z.string().min(1),
  quantity: z.number().nonnegative().nullable(),
  unit: z.string().nullable(),
});

export const POST = route({ body: bodySchema, bodyError: "name é obrigatório" }, async ({ user, body }) => {
  const list = await getLatestShoppingList(user.id);
  if (!list) throw new HttpError(404, "Gere uma lista de compras primeiro.");

  const created = await addCustomShoppingListItem(list.id, body.name, body.quantity, body.unit);
  return NextResponse.json(created, { status: 201 });
});
