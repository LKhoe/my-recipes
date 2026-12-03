import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { currentKitchen } from "@/lib/services/kitchen-session";

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const kitchen = await currentKitchen();
  return NextResponse.json(
    kitchen && {
      activeRecipeId: kitchen.recipe.id,
      activeRecipeTitle: kitchen.recipe.title,
      factor: kitchen.factor,
      servings: kitchen.servings,
      currentStepIndex: kitchen.currentStepIndex,
    },
  );
}
