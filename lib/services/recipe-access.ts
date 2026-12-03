import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { recipe } from "@/lib/db/schema";

/**
 * Who may act on a recipe, in one place. Every recipe-scoped API action asks here first:
 *
 * - `view`: any member. Read the recipe, its tips, cook photos, substitutions; plan it.
 * - `edit`: any member. Change its fields, refill its steps, add or remove its photos.
 * - `authorOnly`: only the member who sent it. Mark it reviewed, delete it.
 * - `personal`: any member, for their own things on it (note, rating, tip, cook photo). Deleting
 *   one stays owner-only in its service (`deleteTip`, `photoStore.removeCookPhoto`).
 *
 * A missing or soft-deleted recipe is "not found" at every level, so nothing can be written to a
 * deleted recipe (and a missing id is a 404, not a foreign-key 500).
 */
export type RecipeAccessLevel = "view" | "edit" | "authorOnly" | "personal";

export type AccessibleRecipe = { id: string; authorId: string };

export const RECIPE_NOT_FOUND_MESSAGE = "Receita não encontrada";
const AUTHOR_ONLY_MESSAGE = "Só quem enviou a receita pode fazer isso.";

/** Thrown by `requireRecipe`; the API's error map turns it into 404 / 403 with this message. */
export class RecipeAccessError extends Error {
  constructor(
    readonly reason: "notFound" | "forbidden",
    message: string,
  ) {
    super(message);
    this.name = "RecipeAccessError";
  }
}

/**
 * The recipe, if `user` may act on it at `level`; throws `RecipeAccessError` otherwise.
 * `forbiddenMessage` is what an `authorOnly` refusal says (each action words it its own way).
 */
export async function requireRecipe(
  user: { id: string },
  recipeId: string,
  level: RecipeAccessLevel,
  { forbiddenMessage = AUTHOR_ONLY_MESSAGE }: { forbiddenMessage?: string } = {},
): Promise<AccessibleRecipe> {
  const [found] = await db
    .select({ id: recipe.id, authorId: recipe.authorId })
    .from(recipe)
    .where(and(eq(recipe.id, recipeId), isNull(recipe.deletedAt)))
    .limit(1);
  if (!found) throw new RecipeAccessError("notFound", RECIPE_NOT_FOUND_MESSAGE);
  if (level === "authorOnly" && found.authorId !== user.id) {
    throw new RecipeAccessError("forbidden", forbiddenMessage);
  }
  return found;
}
