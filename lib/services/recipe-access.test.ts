import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { user } from "@/lib/db/schema";
import type { RecipeInput } from "@/types";
import { createRecipe, softDeleteRecipe } from "./recipe";
import { RecipeAccessError, requireRecipe, type RecipeAccessLevel } from "./recipe-access";

// Integration test against the dev database, like recipe.test.ts (never point DATABASE_URL at the Pi).
describe("recipe access", () => {
  const stamp = Date.now();
  let author: { id: string };
  let other: { id: string };
  let live: string;
  let deleted: string;

  const input: RecipeInput = {
    title: "Receita de teste de acesso",
    description: null,
    servings: null,
    prepTime: null,
    cookTime: null,
    steps: [],
    ingredients: [],
    categoryIds: [],
    tags: [],
    sourceUrl: null,
    videoUrl: null,
  };

  beforeAll(async () => {
    const rows = await db
      .insert(user)
      .values([
        { email: `recipe-access-author-${stamp}@example.com`, name: "Autor" },
        { email: `recipe-access-other-${stamp}@example.com`, name: "Outro" },
      ])
      .returning({ id: user.id });
    [author, other] = rows;
    ({ id: live } = await createRecipe(author.id, input));
    ({ id: deleted } = await createRecipe(author.id, input));
    await softDeleteRecipe(deleted, author.id);
  });

  afterAll(async () => {
    // Recipes cascade from their author.
    await db.delete(user).where(inArray(user.id, [author.id, other.id]));
  });

  async function reason(promise: Promise<unknown>) {
    const err = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    return err instanceof RecipeAccessError ? err.reason : err;
  }

  const levels: RecipeAccessLevel[] = ["view", "edit", "authorOnly", "personal"];

  it.each(levels)("%s: the author gets the recipe", async (level) => {
    await expect(requireRecipe(author, live, level)).resolves.toEqual({ id: live, authorId: author.id });
  });

  it.each(["view", "edit", "personal"] as const)("%s: any other member gets it too", async (level) => {
    await expect(requireRecipe(other, live, level)).resolves.toEqual({ id: live, authorId: author.id });
  });

  it("authorOnly: another member is forbidden, with the action's own message", async () => {
    expect(await reason(requireRecipe(other, live, "authorOnly"))).toBe("forbidden");
    await expect(requireRecipe(other, live, "authorOnly", { forbiddenMessage: "Não pode." })).rejects.toThrow(
      "Não pode.",
    );
  });

  it.each(levels)("%s: a soft-deleted recipe is not found, even for its author", async (level) => {
    expect(await reason(requireRecipe(author, deleted, level))).toBe("notFound");
    expect(await reason(requireRecipe(other, deleted, level))).toBe("notFound");
  });

  it.each(levels)("%s: a missing recipe is not found", async (level) => {
    expect(await reason(requireRecipe(author, `missing-${stamp}`, level))).toBe("notFound");
  });
});
