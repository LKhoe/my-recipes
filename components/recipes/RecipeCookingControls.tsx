"use client";

import { useState } from "react";
import Link from "next/link";
import { ScalableIngredients } from "@/components/recipes/ScalableIngredients";
import { SendToKitchenButton } from "@/components/recipes/SendToKitchenButton";
import { Button } from "@/components/ui/button";
import { ChefHat } from "lucide-react";
import type { RecipeIngredientInput } from "@/types";

export function RecipeCookingControls({
  recipeId,
  originalServings,
  ingredients,
  isActiveInKitchen,
  canSendToKitchen,
}: {
  recipeId: string;
  originalServings: number | null;
  ingredients: RecipeIngredientInput[];
  isActiveInKitchen: boolean;
  /** The kitchen is the household's, so only a logged-in member can put a recipe on it. */
  canSendToKitchen: boolean;
}) {
  const [factor, setFactor] = useState(1);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild>
          <Link href={`/recipes/${recipeId}/cook`}>
            <ChefHat className="size-4" /> Começar a cozinhar
          </Link>
        </Button>
        {canSendToKitchen && (
          <SendToKitchenButton recipeId={recipeId} factor={factor} isActive={isActiveInKitchen} />
        )}
      </div>
      <ScalableIngredients
        originalServings={originalServings}
        ingredients={ingredients}
        onFactorChange={setFactor}
        substituteRecipeId={canSendToKitchen ? recipeId : undefined}
      />
    </div>
  );
}
