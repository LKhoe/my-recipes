import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { goToStep } from "@/lib/services/kitchen-session";

const bodySchema = z.object({
  recipeId: z.string().min(1),
  currentStepIndex: z.number().int().nonnegative(),
});

/** Cook mode's step, applied (and clamped) only while its recipe is still the kitchen's. */
export async function PATCH(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "recipeId e currentStepIndex são obrigatórios" }, { status: 400 });
  }

  const moved = await goToStep(parsed.data.recipeId, parsed.data.currentStepIndex);
  return NextResponse.json(moved ? { applied: true, currentStepIndex: moved.currentStepIndex } : { applied: false });
}
