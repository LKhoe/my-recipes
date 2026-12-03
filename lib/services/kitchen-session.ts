// The kitchen session (GLOSSARY.md): the household's single active recipe, its scale factor and
// current step. The Echo (lib/alexa/skill.ts) and web cook mode are thin adapters over this
// module; every rule about the shared kitchen (clamping, "only while still active", scaling,
// matching an ingredient by voice) lives here and is tested in kitchen-session.test.ts.
//
// SPEC §9.1: one circle-wide row, no per-user scoping. The Echo's mute flag lives in the same row
// but is not part of the session (lib/services/alexa-mute.ts).
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { kitchenState, recipe, SINGLETON_KITCHEN_STATE_ID } from "@/lib/db/schema";
import { groupAlternatives, sharesAmount } from "@/lib/ingredient-alternatives";
import { groupIngredientSections } from "@/lib/ingredient-groups";
import { getRecipeById } from "@/lib/services/recipe";
import { findRecipeIngredient } from "@/lib/services/substitution";
import type { RecipeDetail } from "@/types";

export type KitchenSession = {
  recipe: RecipeDetail;
  /** Multiplier for the stored quantities (formatIngredientLine's `factor`). */
  factor: number;
  /** Servings being cooked, for display: recipe servings × factor, rounded; null without servings. */
  servings: number | null;
  /** Always a valid index into recipe.steps (0 when there are none). */
  currentStepIndex: number;
};

export type StepTarget = "next" | "previous" | number;

/** Same rounding as hooks/use-ingredient-scaling.ts, so the Echo and the web show the same number. */
export function displayServings(recipeServings: number | null, factor: number): number | null {
  return recipeServings ? Math.round(recipeServings * factor) : null;
}

function validFactor(factor: number): boolean {
  return Number.isFinite(factor) && factor > 0;
}

/** The active recipe (null when there is none or it was deleted), its factor and clamped step. */
export async function currentKitchen(): Promise<KitchenSession | null> {
  const [row] = await db
    .select({
      activeRecipeId: kitchenState.activeRecipeId,
      scaleFactor: kitchenState.scaleFactor,
      currentStepIndex: kitchenState.currentStepIndex,
    })
    .from(kitchenState)
    .where(eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID))
    .limit(1);
  if (!row?.activeRecipeId) return null;

  const recipeDetail = await getRecipeById(row.activeRecipeId);
  if (!recipeDetail) return null;

  const factor = validFactor(row.scaleFactor) ? row.scaleFactor : 1;
  const lastIndex = Math.max(recipeDetail.steps.length - 1, 0);
  return {
    recipe: recipeDetail,
    factor,
    servings: displayServings(recipeDetail.servings, factor),
    currentStepIndex: Math.min(Math.max(row.currentStepIndex, 0), lastIndex),
  };
}

export type SendResult = "sent" | "not-found" | "invalid-factor";

/** SPEC §4.1 "Send to kitchen": this recipe, at this factor, from its first step. */
export async function sendToKitchen(recipeId: string, factor: number): Promise<SendResult> {
  if (!validFactor(factor)) return "invalid-factor";

  const [found] = await db
    .select({ id: recipe.id })
    .from(recipe)
    .where(and(eq(recipe.id, recipeId), isNull(recipe.deletedAt)))
    .limit(1);
  if (!found) return "not-found";

  const values = { activeRecipeId: recipeId, scaleFactor: factor, currentStepIndex: 0, updatedAt: new Date() };
  await db
    .insert(kitchenState)
    .values({ id: SINGLETON_KITCHEN_STATE_ID, ...values })
    .onConflictDoUpdate({ target: kitchenState.id, set: values });
  return "sent";
}

/**
 * Moves the kitchen's step, clamped to the recipe's steps, but only while `recipeId` is still the
 * active recipe: a stale cook-mode tab, or an Echo that read the kitchen just before someone sent
 * another recipe, can't move the recipe the household is cooking now. One UPDATE, so the read of
 * the current step and the write can't interleave with another request.
 *
 * Returns the new position, or null when `recipeId` isn't the active recipe.
 */
export async function goToStep(
  recipeId: string,
  target: StepTarget,
): Promise<{ currentStepIndex: number; totalSteps: number } | null> {
  const totalSteps = sql<number>`jsonb_array_length(${recipe.steps})`;
  const lastIndex = sql`greatest(${totalSteps} - 1, 0)`;
  // The stored index may be past the end if the recipe lost steps since; start from a valid one.
  const from = sql`least(greatest(${kitchenState.currentStepIndex}, 0), ${lastIndex})`;
  const wanted =
    target === "next"
      ? sql`${from} + 1`
      : target === "previous"
        ? sql`${from} - 1`
        : sql`${Number.isFinite(target) ? Math.trunc(target) : 0}::int`;

  const [row] = await db
    .update(kitchenState)
    .set({ currentStepIndex: sql`least(greatest(${wanted}, 0), ${lastIndex})`, updatedAt: new Date() })
    .from(recipe)
    .where(
      and(
        eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID),
        eq(kitchenState.activeRecipeId, recipeId),
        eq(recipe.id, kitchenState.activeRecipeId),
        isNull(recipe.deletedAt),
      ),
    )
    .returning({ currentStepIndex: kitchenState.currentStepIndex, totalSteps });

  return row ? { currentStepIndex: row.currentStepIndex, totalSteps: Number(row.totalSteps) } : null;
}

export type SetFactorResult = "applied" | "not-active" | "invalid-factor";

/** Rescales the kitchen, with the same "only while `recipeId` is still active" guard as goToStep. */
export async function setKitchenFactor(recipeId: string, factor: number): Promise<SetFactorResult> {
  if (!validFactor(factor)) return "invalid-factor";
  const result = await db
    .update(kitchenState)
    .set({ scaleFactor: factor, updatedAt: new Date() })
    .where(and(eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID), eq(kitchenState.activeRecipeId, recipeId)))
    .returning({ id: kitchenState.id });
  return result.length > 0 ? "applied" : "not-active";
}

export type IngredientAmount = { name: string; quantity: number | null; unit: string | null; note: string | null };

export type QuantityAnswer = IngredientAmount & {
  /** "Or" options with an amount of their own ("90 g óleo"); those sharing it are folded into `name`. */
  others: IngredientAmount[];
};

/**
 * "Quanto vai de açúcar?": the ingredient the cook means (ignoring accents and case, and a name
 * that only contains the other: "farinha" → "farinha de trigo"), scaled by the kitchen's factor,
 * with the recipe's own "or" options ("manteiga ou margarina"). Asking for an option ("margarina")
 * answers the whole choice. Pure: the caller passes the session it already read.
 */
export function quantityOf(kitchen: KitchenSession, name: string): QuantityAnswer | null {
  const ingredients = kitchen.recipe.ingredients;
  const target = findRecipeIngredient(ingredients, name);
  if (!target) return null;

  const scaled = (i: (typeof ingredients)[number]): IngredientAmount => ({
    name: i.ingredientName,
    quantity: i.quantity !== null ? i.quantity * kitchen.factor : null,
    unit: i.unit,
    note: i.note,
  });

  // groupAlternatives expects rows of one section: an option never crosses a section heading.
  for (const section of groupIngredientSections(ingredients)) {
    for (const { primary, alternatives } of groupAlternatives(section.rows)) {
      const options = [primary, ...alternatives].map((row) => row.item);
      if (!options.includes(target)) continue;

      const main = primary.item;
      const alts = alternatives.map((a) => a.item);
      const sharing = alts.filter((a) => sharesAmount(main, a));
      return {
        ...scaled(main),
        name: [main, ...sharing].map((i) => i.ingredientName).join(" ou "),
        others: alts.filter((a) => !sharing.includes(a)).map(scaled),
      };
    }
  }
  return { ...scaled(target), others: [] };
}
