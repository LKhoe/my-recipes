import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { sendToKitchen } from "@/lib/services/kitchen-session";

const bodySchema = z.object({
  recipeId: z.string().min(1),
  // Range checks (> 0) are the session's, so the answer is the same 400 from any caller.
  factor: z.number().max(1000).default(1),
});

export async function POST(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "recipeId é obrigatório" }, { status: 400 });
  }

  const result = await sendToKitchen(parsed.data.recipeId, parsed.data.factor);
  if (result === "not-found") {
    return NextResponse.json({ error: "Receita não encontrada" }, { status: 404 });
  }
  if (result === "invalid-factor") {
    return NextResponse.json({ error: "O fator deve ser maior que zero" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
