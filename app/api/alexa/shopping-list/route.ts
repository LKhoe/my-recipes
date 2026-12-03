import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import {
  addCustomShoppingListItem,
  getMostRecentShoppingListAcrossCircle,
} from "@/lib/services/shopping-list";

const bodySchema = z.object({
  name: z.string().min(1),
  quantity: z.number().nonnegative().nullable().optional(),
  unit: z.string().nullable().optional(),
});

export const POST = route(
  { auth: "alexaToken", body: bodySchema, bodyError: "name é obrigatório" },
  async ({ body }) => {
    const list = await getMostRecentShoppingListAcrossCircle();
    if (!list) throw new HttpError(404, "Nenhuma lista de compras existe ainda.");

    const created = await addCustomShoppingListItem(list.id, body.name, body.quantity ?? null, body.unit ?? null);
    return NextResponse.json(created, { status: 201 });
  },
);
