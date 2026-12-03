import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { setKitchenFactor } from "@/lib/services/kitchen-session";

const bodySchema = z.object({
  recipeId: z.string().min(1),
  factor: z.number().positive().max(1000),
});

/** Cook mode's scale factor, applied only while its recipe is still the kitchen's. */
export const PATCH = route(
  { body: bodySchema, bodyError: "recipeId e um fator positivo são obrigatórios" },
  async ({ body }) => {
    const result = await setKitchenFactor(body.recipeId, body.factor);
    if (result === "invalid-factor") throw new HttpError(400, "O fator deve ser maior que zero");
    return { applied: result === "applied" };
  },
);
