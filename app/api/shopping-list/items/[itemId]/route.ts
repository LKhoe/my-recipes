import { z } from "zod";
import { HttpError, readJson, route } from "@/lib/api/route";
import {
  removeShoppingListItem,
  setShoppingListItemChecked,
  updateShoppingListItem,
  userOwnsShoppingListItem,
} from "@/lib/services/shopping-list";

const bodySchema = z.object({
  checked: z.boolean().optional(),
  quantity: z.number().nonnegative().nullable().optional(),
  unit: z.string().nullable().optional(),
});

async function requireOwnItem(userId: string, itemId: string) {
  if (!(await userOwnsShoppingListItem(userId, itemId))) throw new HttpError(404, "Não encontrado");
}

export const PATCH = route({}, async ({ user, params, request }) => {
  await requireOwnItem(user.id, params.itemId);
  // Read after the ownership check, as before.
  const body = await readJson(request, bodySchema, "Corpo da requisição inválido");

  if (body.checked !== undefined) {
    await setShoppingListItemChecked(params.itemId, body.checked);
  }
  if (body.quantity !== undefined || body.unit !== undefined) {
    await updateShoppingListItem(params.itemId, { quantity: body.quantity ?? null, unit: body.unit ?? null });
  }
  return { ok: true };
});

export const DELETE = route({}, async ({ user, params }) => {
  await requireOwnItem(user.id, params.itemId);
  await removeShoppingListItem(params.itemId);
  return { ok: true };
});
