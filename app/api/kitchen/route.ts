import { route } from "@/lib/api/route";
import { currentKitchen } from "@/lib/services/kitchen-session";

export const GET = route({}, async () => {
  const kitchen = await currentKitchen();
  return (
    kitchen && {
      activeRecipeId: kitchen.recipe.id,
      activeRecipeTitle: kitchen.recipe.title,
      factor: kitchen.factor,
      servings: kitchen.servings,
      currentStepIndex: kitchen.currentStepIndex,
    }
  );
});
