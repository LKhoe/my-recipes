import { z } from "zod";
import { route } from "@/lib/api/route";
import { getUserNote, setUserNote } from "@/lib/services/note";
import { requireRecipe } from "@/lib/services/recipe-access";

const bodySchema = z.object({ body: z.string().max(4000) });

export const GET = route({}, async ({ user, params }) => {
  await requireRecipe(user, params.id, "personal");
  return { body: await getUserNote(user.id, params.id) };
});

export const PUT = route({ body: bodySchema, bodyError: "O campo body é obrigatório" }, async ({ user, body, params }) => {
  await requireRecipe(user, params.id, "personal");
  await setUserNote(user.id, params.id, body.body);
  return { ok: true };
});
