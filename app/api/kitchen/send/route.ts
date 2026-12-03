import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { sendToKitchen } from "@/lib/services/kitchen-session";

const bodySchema = z.object({
  recipeId: z.string().min(1),
  // Range checks (> 0) are the session's, so the answer is the same 400 from any caller.
  factor: z.number().max(1000).default(1),
});

// sendToKitchen refuses a missing or deleted recipe itself (the Alexa skill calls it too).
export const POST = route({ body: bodySchema, bodyError: "recipeId é obrigatório" }, async ({ body }) => {
  const result = await sendToKitchen(body.recipeId, body.factor);
  if (result === "not-found") throw new HttpError(404, "Receita não encontrada");
  if (result === "invalid-factor") throw new HttpError(400, "O fator deve ser maior que zero");
  return { ok: true };
});
