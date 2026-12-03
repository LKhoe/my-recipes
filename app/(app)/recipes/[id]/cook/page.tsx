import { notFound } from "next/navigation";
import { getSession } from "@/lib/session";
import { getRecipeById } from "@/lib/services/recipe";
import { currentKitchen } from "@/lib/services/kitchen-session";
import { CookModeClient } from "@/components/recipes/CookModeClient";

export default async function CookModePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  // Visitors cook from the page alone: without a session the household kitchen isn't read, so
  // their step and scale changes are never pushed to it.
  const [recipe, kitchen] = await Promise.all([getRecipeById(id), session?.user ? currentKitchen() : null]);

  if (!recipe) notFound();

  // While this is the kitchen's recipe, cook mode starts where the kitchen is and follows it.
  const active = kitchen?.recipe.id === recipe.id ? kitchen : null;

  return (
    <CookModeClient
      recipeId={recipe.id}
      title={recipe.title}
      originalServings={recipe.servings}
      ingredients={recipe.ingredients}
      steps={recipe.steps}
      isActiveInKitchen={Boolean(active)}
      initialStepIndex={active?.currentStepIndex ?? 0}
      initialFactor={active?.factor ?? 1}
      canSubstitute={Boolean(session?.user)}
    />
  );
}
