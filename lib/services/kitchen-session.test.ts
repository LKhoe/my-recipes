import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { kitchenState, SINGLETON_KITCHEN_STATE_ID, user } from "@/lib/db/schema";
import type { RecipeInput } from "@/types";
import {
  currentKitchen,
  displayServings,
  goToStep,
  quantityOf,
  sendToKitchen,
  setKitchenFactor,
} from "./kitchen-session";
import { createRecipe, softDeleteRecipe } from "./recipe";

// Integration test against the dev database, like recipe.test.ts (never point DATABASE_URL at the
// Pi). The kitchen is one row for the whole household, so the row as it was is put back afterwards.
describe("kitchen session", () => {
  const testEmail = `kitchen-session-test-${Date.now()}@example.com`;
  let userId: string;
  let saved: typeof kitchenState.$inferSelect | undefined;
  let bolo: string;
  let semPorcoes: string;
  let pudim: string;

  const base: Omit<RecipeInput, "title" | "servings" | "steps" | "ingredients"> = {
    description: null,
    prepTime: null,
    cookTime: null,
    categoryIds: [],
    tags: [],
    sourceUrl: null,
    videoUrl: null,
  };

  beforeAll(async () => {
    [saved] = await db.select().from(kitchenState).where(eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID));
    const [created] = await db
      .insert(user)
      .values({ email: testEmail, name: "Kitchen Session Test" })
      .returning({ id: user.id });
    userId = created.id;

    ({ id: bolo } = await createRecipe(userId, {
      ...base,
      title: "Bolo de teste da cozinha",
      servings: 4,
      steps: [{ text: "Bata." }, { text: "Asse." }, { text: "Desenforme." }],
      ingredients: [
        { ingredientName: "açúcar", quantity: 2, unit: "xíc", note: null, group: "Massa" },
        { ingredientName: "manteiga", quantity: 100, unit: "g", note: null, group: "Massa" },
        { ingredientName: "margarina", quantity: 100, unit: "g", note: null, group: "Massa", alternative: true },
        { ingredientName: "óleo", quantity: 90, unit: "ml", note: null, group: "Massa", alternative: true },
        // Same name in another section: an option never crosses a heading.
        { ingredientName: "leite condensado", quantity: 1, unit: "lata", note: null, group: "Cobertura" },
      ],
    }));
    ({ id: semPorcoes } = await createRecipe(userId, {
      ...base,
      title: "Receita sem porções de teste da cozinha",
      servings: null,
      steps: [],
      ingredients: [{ ingredientName: "farinha de trigo", quantity: 3, unit: "xíc", note: null }],
    }));
    ({ id: pudim } = await createRecipe(userId, {
      ...base,
      title: "Pudim de teste da cozinha",
      servings: 8,
      steps: [{ text: "Misture." }, { text: "Asse." }],
      ingredients: [],
    }));
  });

  beforeEach(async () => {
    await db.delete(kitchenState).where(eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID));
  });

  afterAll(async () => {
    await db.delete(kitchenState).where(eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID));
    if (saved) await db.insert(kitchenState).values(saved);
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  it("is empty until a recipe is sent", async () => {
    expect(await currentKitchen()).toBeNull();
  });

  it("stores the factor and derives the servings shown from it", async () => {
    expect(await sendToKitchen(bolo, 1.5)).toBe("sent");
    const kitchen = await currentKitchen();
    expect(kitchen).toMatchObject({ factor: 1.5, servings: 6, currentStepIndex: 0 });
    expect(kitchen?.recipe.id).toBe(bolo);

    // ×2 on a recipe without servings keeps its factor; there are just no servings to show.
    expect(await sendToKitchen(semPorcoes, 2)).toBe("sent");
    expect(await currentKitchen()).toMatchObject({ factor: 2, servings: null });

    expect(displayServings(3, 1.5)).toBe(5); // rounded like the web's stepper
  });

  it("refuses a missing or deleted recipe and a factor that isn't positive", async () => {
    expect(await sendToKitchen("no-such-recipe", 1)).toBe("not-found");
    expect(await sendToKitchen(bolo, 0)).toBe("invalid-factor");
    expect(await sendToKitchen(bolo, -1)).toBe("invalid-factor");
    expect(await sendToKitchen(bolo, Number.NaN)).toBe("invalid-factor");
    expect(await currentKitchen()).toBeNull();

    const { id: apagada } = await createRecipe(userId, {
      ...base,
      title: "Receita apagada de teste da cozinha",
      servings: 2,
      steps: [],
      ingredients: [],
    });
    expect(await sendToKitchen(apagada, 1)).toBe("sent");
    await softDeleteRecipe(apagada, userId);
    expect(await currentKitchen()).toBeNull();
    expect(await goToStep(apagada, "next")).toBeNull();
    expect(await sendToKitchen(apagada, 1)).toBe("not-found");
  });

  it("clamps every move to the recipe's steps", async () => {
    await sendToKitchen(bolo, 1);
    expect(await goToStep(bolo, "previous")).toEqual({ currentStepIndex: 0, totalSteps: 3 });
    expect(await goToStep(bolo, "next")).toEqual({ currentStepIndex: 1, totalSteps: 3 });
    expect(await goToStep(bolo, "next")).toEqual({ currentStepIndex: 2, totalSteps: 3 });
    expect(await goToStep(bolo, "next")).toEqual({ currentStepIndex: 2, totalSteps: 3 });
    expect(await goToStep(bolo, 99)).toEqual({ currentStepIndex: 2, totalSteps: 3 });
    expect(await goToStep(bolo, -4)).toEqual({ currentStepIndex: 0, totalSteps: 3 });
    expect(await goToStep(bolo, 1)).toEqual({ currentStepIndex: 1, totalSteps: 3 });
    expect((await currentKitchen())?.currentStepIndex).toBe(1);

    // A recipe with no steps stays on 0.
    await sendToKitchen(semPorcoes, 1);
    expect(await goToStep(semPorcoes, "next")).toEqual({ currentStepIndex: 0, totalSteps: 0 });
  });

  it("clamps a stored step past the end (the recipe lost steps since)", async () => {
    await sendToKitchen(bolo, 1);
    await db.update(kitchenState).set({ currentStepIndex: 7 }).where(eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID));
    expect((await currentKitchen())?.currentStepIndex).toBe(2);
    expect(await goToStep(bolo, "previous")).toEqual({ currentStepIndex: 1, totalSteps: 3 });
  });

  it("moves and rescales only the recipe that is still active", async () => {
    // The Echo (or a cook-mode tab) read the bolo; someone sends the pudim before it moves.
    await sendToKitchen(bolo, 1);
    await goToStep(bolo, "next");
    await sendToKitchen(pudim, 1);

    expect(await goToStep(bolo, "next")).toBeNull(); // the skill's "next"
    expect(await goToStep(bolo, 2)).toBeNull(); // PATCH /api/kitchen/step from a stale tab
    expect(await setKitchenFactor(bolo, 3)).toBe("not-active"); // PATCH /api/kitchen/scale
    expect(await currentKitchen()).toMatchObject({ factor: 1, currentStepIndex: 0 });
    expect((await currentKitchen())?.recipe.id).toBe(pudim);

    expect(await setKitchenFactor(pudim, 0.5)).toBe("applied");
    expect(await setKitchenFactor(pudim, 0)).toBe("invalid-factor");
    expect(await currentKitchen()).toMatchObject({ factor: 0.5, servings: 4 });
  });

  it("answers a quantity ignoring accents, scaled, with the 'or' options of its section", async () => {
    await sendToKitchen(bolo, 1.5);
    const kitchen = (await currentKitchen())!;

    expect(quantityOf(kitchen, "acucar")).toEqual({ name: "açúcar", quantity: 3, unit: "xíc", note: null, others: [] });
    const butter = {
      name: "manteiga ou margarina",
      quantity: 150,
      unit: "g",
      note: null,
      others: [{ name: "óleo", quantity: 135, unit: "ml", note: null }],
    };
    expect(quantityOf(kitchen, "Manteiga")).toEqual(butter);
    expect(quantityOf(kitchen, "margarina")).toEqual(butter); // an option answers the whole choice
    expect(quantityOf(kitchen, "leite condensado")).toEqual({
      name: "leite condensado",
      quantity: 1.5,
      unit: "lata",
      note: null,
      others: [],
    });
    expect(quantityOf(kitchen, "chocolate")).toBeNull();

    await sendToKitchen(semPorcoes, 2);
    expect(quantityOf((await currentKitchen())!, "farinha")).toMatchObject({ name: "farinha de trigo", quantity: 6 });
  });
});
