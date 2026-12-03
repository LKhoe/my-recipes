import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { setKitchenFactor } from "@/lib/services/kitchen-session";

const bodySchema = z.object({
  recipeId: z.string().min(1),
  factor: z.number().positive().max(1000),
});

/** Cook mode's scale factor, applied only while its recipe is still the kitchen's. */
export async function PATCH(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "recipeId e um fator positivo são obrigatórios" }, { status: 400 });
  }

  const result = await setKitchenFactor(parsed.data.recipeId, parsed.data.factor);
  if (result === "invalid-factor") {
    return NextResponse.json({ error: "O fator deve ser maior que zero" }, { status: 400 });
  }
  return NextResponse.json({ applied: result === "applied" });
}
