import { z } from "zod";
import { route } from "@/lib/api/route";
import { goToStep } from "@/lib/services/kitchen-session";

const bodySchema = z.object({
  recipeId: z.string().min(1),
  currentStepIndex: z.number().int().nonnegative(),
});

/** Cook mode's step, applied (and clamped) only while its recipe is still the kitchen's. */
export const PATCH = route(
  { body: bodySchema, bodyError: "recipeId e currentStepIndex são obrigatórios" },
  async ({ body }) => {
    const moved = await goToStep(body.recipeId, body.currentStepIndex);
    return moved ? { applied: true, currentStepIndex: moved.currentStepIndex } : { applied: false };
  },
);
