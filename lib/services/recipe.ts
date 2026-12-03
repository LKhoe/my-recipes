import { and, desc, eq, exists, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import {
  recipe,
  recipeImage,
  recipeIngredient,
  recipeCategory,
  recipeTag,
  ingredient,
  category,
  tag,
  user,
} from "@/lib/db/schema";
import { photoStore, type PhotoStore } from "@/lib/services/photo-store";
import { findOrCreateIngredient } from "@/lib/services/ingredient";
import { cleanAlternativeFlags } from "@/lib/ingredient-alternatives";
import { normalizeGroupLabel } from "@/lib/ingredient-groups";
import { normalizeUnit } from "@/lib/services/ingredient-parser";
import { sourceKey } from "@/lib/source-url";
import { findOrCreateTag } from "@/lib/services/tag";
import { buildTitleSearch, withSearchThresholds } from "@/lib/services/recipe-search";
import { cleanSearchQuery, escapeLike } from "@/lib/recipe-search";
import type { RecipeDetail, RecipeInput, RecipeListItem } from "@/types";

// Accent-insensitive ILIKE (SPEC §4.2's "adequate at this scale" plain-ILIKE search) — plain
// `ilike()` alone would miss e.g. "salmao" typed against a recipe titled "Salmão...", which is
// common in pt-BR (non-Brazilian keyboards, fast typing, autocomplete stripping diacritics).
// unaccent() is a Postgres contrib extension enabled via migration 0002, not a new dependency.
function unaccentIlike(column: AnyPgColumn, pattern: string): SQL {
  return sql`unaccent(${column}) ilike unaccent(${pattern})`;
}

async function replaceRecipeAssociations(
  tx: typeof db,
  recipeId: string,
  input: Pick<RecipeInput, "ingredients" | "categoryIds" | "tags">,
) {
  await tx.delete(recipeIngredient).where(eq(recipeIngredient.recipeId, recipeId));
  await tx.delete(recipeCategory).where(eq(recipeCategory.recipeId, recipeId));
  await tx.delete(recipeTag).where(eq(recipeTag.recipeId, recipeId));

  const ingredients = cleanAlternativeFlags(
    input.ingredients.map((item) => ({ ...item, group: normalizeGroupLabel(item.group) })),
  );
  for (const [index, item] of ingredients.entries()) {
    const canonical = await findOrCreateIngredient(item.ingredientName);
    await tx.insert(recipeIngredient).values({
      recipeId,
      ingredientId: canonical.id,
      quantity: item.quantity !== null ? String(item.quantity) : null,
      // Normalized here (not trusted from the caller) so it holds regardless of which path the
      // data arrives by — manual form free-text, LLM extraction, or JSON-LD import.
      unit: normalizeUnit(item.unit),
      note: item.note,
      group: item.group,
      isAlternative: item.alternative ?? false,
      order: index,
    });
  }

  for (const categoryId of input.categoryIds) {
    await tx.insert(recipeCategory).values({ recipeId, categoryId }).onConflictDoNothing();
  }

  for (const tagName of input.tags) {
    const canonical = await findOrCreateTag(tagName);
    await tx.insert(recipeTag).values({ recipeId, tagId: canonical.id }).onConflictDoNothing();
  }
}

export type CreateRecipeOptions = {
  reviewPending?: boolean;
  /**
   * The source page's or video's photo (SPEC §4.6), attached as photo 0 once the recipe exists.
   * The photo store decides whether it is kept as a URL or re-hosted, and `safeFetch` guards the
   * download, so this can come straight from the browser.
   */
  coverUrl?: string | null;
};

export type CreateRecipeDeps = { photoStore?: Pick<PhotoStore, "addRecipePhoto"> };

/**
 * `coverAttached` is false when a cover was asked for but couldn't be attached (fetch failed, not
 * an image...): the recipe is kept anyway and the user can add a photo by hand. Without a cover it
 * is always true.
 */
export async function createRecipe(
  authorId: string,
  input: RecipeInput,
  opts: CreateRecipeOptions = {},
  { photoStore: store = photoStore }: CreateRecipeDeps = {},
): Promise<{ id: string; coverAttached: boolean }> {
  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(recipe)
      .values({
        authorId,
        title: input.title,
        description: input.description,
        servings: input.servings,
        prepTime: input.prepTime,
        cookTime: input.cookTime,
        steps: input.steps,
        sourceUrl: input.sourceUrl,
        videoUrl: input.videoUrl,
        reviewPending: opts.reviewPending ?? false,
      })
      .returning({ id: recipe.id });

    await replaceRecipeAssociations(tx as unknown as typeof db, row.id, input);

    return row;
  });

  // After the commit: the photo store writes its row through `db`, and a slow download shouldn't
  // hold the transaction open. The recipe has no photos yet, so the cover is photo 0.
  let coverAttached = true;
  if (opts.coverUrl) {
    try {
      await store.addRecipePhoto(created.id, { url: opts.coverUrl });
    } catch (err) {
      coverAttached = false;
      // The message only: never the URL's query string or a stack with request details.
      console.warn(`[recipe] ${created.id}: cover not attached:`, (err as Error).message);
    }
  }

  return { id: created.id, coverAttached };
}

/** `markReviewed` clears the pending-review flag; callers only pass it for the recipe's author. */
export async function updateRecipe(
  recipeId: string,
  input: RecipeInput,
  opts: { markReviewed?: boolean } = {},
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(recipe)
      .set({
        title: input.title,
        description: input.description,
        servings: input.servings,
        prepTime: input.prepTime,
        cookTime: input.cookTime,
        steps: input.steps,
        sourceUrl: input.sourceUrl,
        videoUrl: input.videoUrl,
        ...(opts.markReviewed ? { reviewPending: false } : {}),
        updatedAt: new Date(),
      })
      .where(eq(recipe.id, recipeId));

    await replaceRecipeAssociations(tx as unknown as typeof db, recipeId, input);
  });
}

export async function softDeleteRecipe(recipeId: string, userId: string): Promise<boolean> {
  const result = await db
    .update(recipe)
    .set({ deletedAt: new Date() })
    .where(and(eq(recipe.id, recipeId), eq(recipe.authorId, userId), isNull(recipe.deletedAt)))
    .returning({ id: recipe.id });
  return result.length > 0;
}

/** Only the author can sign off on an imported recipe. */
export async function markRecipeReviewed(recipeId: string, userId: string): Promise<boolean> {
  const result = await db
    .update(recipe)
    .set({ reviewPending: false })
    .where(and(eq(recipe.id, recipeId), eq(recipe.authorId, userId), isNull(recipe.deletedAt)))
    .returning({ id: recipe.id });
  return result.length > 0;
}

export async function countPendingReview(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(recipe)
    .where(and(eq(recipe.authorId, userId), eq(recipe.reviewPending, true), isNull(recipe.deletedAt)));
  return row?.count ?? 0;
}

export type RecipeSourceMatch = { id: string; title: string; authorName: string | null };

/**
 * Every recipe in the collection by the key of its source page and video (lib/source-url.ts), to
 * tell the user a link was already imported. Compared in code, not SQL, since the same link can be
 * written many ways; a few hundred rows at this app's scale.
 */
export async function mapRecipesBySource(): Promise<Map<string, RecipeSourceMatch[]>> {
  const rows = await db
    .select({
      id: recipe.id,
      title: recipe.title,
      authorName: user.name,
      sourceUrl: recipe.sourceUrl,
      videoUrl: recipe.videoUrl,
    })
    .from(recipe)
    .leftJoin(user, eq(recipe.authorId, user.id))
    .where(and(isNull(recipe.deletedAt), or(isNotNull(recipe.sourceUrl), isNotNull(recipe.videoUrl))))
    .orderBy(desc(recipe.createdAt));

  const byKey = new Map<string, RecipeSourceMatch[]>();
  for (const row of rows) {
    const keys = new Set([sourceKey(row.sourceUrl), sourceKey(row.videoUrl)]);
    for (const key of keys) {
      if (!key) continue;
      byKey.set(key, [...(byKey.get(key) ?? []), { id: row.id, title: row.title, authorName: row.authorName }]);
    }
  }
  return byKey;
}

/** The recipes already imported from this page or video, newest first. */
export async function findRecipesBySource(url: string): Promise<RecipeSourceMatch[]> {
  const key = sourceKey(url);
  if (!key) return [];
  return (await mapRecipesBySource()).get(key) ?? [];
}

/** The ids, among these, of recipes that came from a video. */
export async function filterVideoRecipeIds(recipeIds: string[]): Promise<Set<string>> {
  if (recipeIds.length === 0) return new Set();
  const rows = await db
    .select({ id: recipe.id })
    .from(recipe)
    .where(and(inArray(recipe.id, recipeIds), isNotNull(recipe.videoUrl)));
  return new Set(rows.map((r) => r.id));
}

export type RecipeListFilters = {
  /** Plain-text query, ILIKE'd against title/description/ingredient names (SPEC §4.2). */
  q?: string;
  categoryId?: string;
  tag?: string;
  ingredient?: string;
  /** Only this user's recipes still waiting for review. */
  pendingReviewFor?: string;
};

export async function listRecipes(filters: RecipeListFilters = {}): Promise<RecipeListItem[]> {
  const conditions = [isNull(recipe.deletedAt)];

  // Title: fuzzy (pg_trgm, shared with the Alexa skill). Description and ingredient names keep the
  // plain accent-insensitive substring match: they are prose and short words, not names to mistype.
  const titleSearch = buildTitleSearch(filters.q, recipe.title);
  if (titleSearch) {
    const pattern = `%${escapeLike(cleanSearchQuery(filters.q))}%`;
    conditions.push(
      or(
        titleSearch.match,
        unaccentIlike(recipe.description, pattern),
        exists(
          db
            .select({ n: sql`1` })
            .from(recipeIngredient)
            .innerJoin(ingredient, eq(recipeIngredient.ingredientId, ingredient.id))
            .where(and(eq(recipeIngredient.recipeId, recipe.id), unaccentIlike(ingredient.name, pattern))),
        ),
      )!,
    );
  }

  if (filters.pendingReviewFor) {
    conditions.push(eq(recipe.authorId, filters.pendingReviewFor), eq(recipe.reviewPending, true));
  }

  if (filters.categoryId) {
    conditions.push(
      exists(
        db
          .select({ n: sql`1` })
          .from(recipeCategory)
          .where(and(eq(recipeCategory.recipeId, recipe.id), eq(recipeCategory.categoryId, filters.categoryId))),
      ),
    );
  }

  if (filters.tag) {
    const pattern = `%${filters.tag}%`;
    conditions.push(
      exists(
        db
          .select({ n: sql`1` })
          .from(recipeTag)
          .innerJoin(tag, eq(recipeTag.tagId, tag.id))
          .where(and(eq(recipeTag.recipeId, recipe.id), unaccentIlike(tag.name, pattern))),
      ),
    );
  }

  if (filters.ingredient) {
    const pattern = `%${filters.ingredient}%`;
    conditions.push(
      exists(
        db
          .select({ n: sql`1` })
          .from(recipeIngredient)
          .innerJoin(ingredient, eq(recipeIngredient.ingredientId, ingredient.id))
          .where(and(eq(recipeIngredient.recipeId, recipe.id), unaccentIlike(ingredient.name, pattern))),
      ),
    );
  }

  const selectRows = (executor: Pick<typeof db, "select">) =>
    executor
      .select({
        id: recipe.id,
        title: recipe.title,
        description: recipe.description,
        authorName: user.name,
        reviewPending: recipe.reviewPending,
        hasSteps: sql<boolean>`jsonb_array_length(${recipe.steps}) > 0`,
        createdAt: recipe.createdAt,
      })
      .from(recipe)
      .leftJoin(user, eq(recipe.authorId, user.id))
      .where(and(...conditions))
      .orderBy(
        // With a query: exact title, then titles starting with it, then the best fit; newest breaks ties.
        ...(titleSearch ? [desc(titleSearch.exact), desc(titleSearch.prefix), desc(titleSearch.score)] : []),
        desc(recipe.createdAt),
      );
  const rows = titleSearch ? await withSearchThresholds(selectRows) : await selectRows(db);

  const results: RecipeListItem[] = [];
  for (const row of rows) {
    const [image] = await db
      .select({ path: recipeImage.path })
      .from(recipeImage)
      .where(eq(recipeImage.recipeId, row.id))
      .orderBy(recipeImage.order)
      .limit(1);

    const categoryRows = await db
      .select({ name: category.name })
      .from(recipeCategory)
      .innerJoin(category, eq(recipeCategory.categoryId, category.id))
      .where(eq(recipeCategory.recipeId, row.id));

    results.push({
      id: row.id,
      title: row.title,
      description: row.description,
      authorName: row.authorName,
      imagePath: image?.path ?? null,
      categories: categoryRows.map((c) => c.name),
      reviewPending: row.reviewPending,
      hasSteps: row.hasSteps,
      createdAt: row.createdAt.toISOString(),
    });
  }

  return results;
}

export type RecipeNameMatch = {
  id: string;
  title: string;
  imagePath: string | null;
  hasSteps: boolean;
  /** 0..1 title fit (see recipe-search.ts); lets the skill start a clear winner without asking. */
  score: number;
};

/**
 * The Alexa skill's "preparar cheesecake": recipes whose title contains the spoken name or is
 * close to it, through the same pg_trgm search as the web list (lib/services/recipe-search.ts, which
 * survives a misheard letter or a dropped accent). Recipes with a method come first (she can only
 * cook those), then an exact title, then titles containing the name, then the best fit.
 */
export async function searchRecipesByTitle(query: string, limit = 5): Promise<RecipeNameMatch[]> {
  const titleSearch = buildTitleSearch(query, recipe.title);
  if (!titleSearch) return [];

  const hasSteps = sql<boolean>`jsonb_array_length(${recipe.steps}) > 0`;

  const rows = await withSearchThresholds((tx) =>
    tx
      .select({ id: recipe.id, title: recipe.title, hasSteps, score: titleSearch.score })
      .from(recipe)
      .where(and(isNull(recipe.deletedAt), titleSearch.match))
      .orderBy(
        desc(hasSteps),
        desc(titleSearch.exact),
        desc(titleSearch.contains),
        desc(titleSearch.score),
        desc(recipe.createdAt),
      )
      .limit(limit),
  );
  if (rows.length === 0) return [];

  // Each recipe's first photo. A correlated subquery in the select above doesn't work: drizzle
  // writes its columns unqualified, so "recipe_id" = "id" compared the image with itself.
  const images = await db
    .select({ recipeId: recipeImage.recipeId, path: recipeImage.path })
    .from(recipeImage)
    .where(inArray(recipeImage.recipeId, rows.map((r) => r.id)))
    .orderBy(recipeImage.order);
  const firstImage = new Map<string, string>();
  for (const image of images) if (!firstImage.has(image.recipeId)) firstImage.set(image.recipeId, image.path);

  return rows.map((r) => ({ ...r, score: Number(r.score), imagePath: firstImage.get(r.id) ?? null }));
}

export async function getRecipeById(recipeId: string): Promise<RecipeDetail | null> {
  const [row] = await db
    .select({
      id: recipe.id,
      authorId: recipe.authorId,
      authorName: user.name,
      title: recipe.title,
      description: recipe.description,
      servings: recipe.servings,
      prepTime: recipe.prepTime,
      cookTime: recipe.cookTime,
      steps: recipe.steps,
      sourceUrl: recipe.sourceUrl,
      videoUrl: recipe.videoUrl,
      reviewPending: recipe.reviewPending,
      createdAt: recipe.createdAt,
      updatedAt: recipe.updatedAt,
    })
    .from(recipe)
    .leftJoin(user, eq(recipe.authorId, user.id))
    .where(and(eq(recipe.id, recipeId), isNull(recipe.deletedAt)))
    .limit(1);

  if (!row) return null;

  const images = await db
    .select({ id: recipeImage.id, path: recipeImage.path, order: recipeImage.order })
    .from(recipeImage)
    .where(eq(recipeImage.recipeId, recipeId))
    .orderBy(recipeImage.order);

  const ingredientRows = await db
    .select({
      ingredientName: ingredient.name,
      quantity: recipeIngredient.quantity,
      unit: recipeIngredient.unit,
      note: recipeIngredient.note,
      group: recipeIngredient.group,
      alternative: recipeIngredient.isAlternative,
    })
    .from(recipeIngredient)
    .innerJoin(ingredient, eq(recipeIngredient.ingredientId, ingredient.id))
    .where(eq(recipeIngredient.recipeId, recipeId))
    .orderBy(recipeIngredient.order);

  const categoryRows = await db
    .select({ id: recipeCategory.categoryId })
    .from(recipeCategory)
    .where(eq(recipeCategory.recipeId, recipeId));

  const tagRows = await db
    .select({ name: tag.name })
    .from(recipeTag)
    .innerJoin(tag, eq(recipeTag.tagId, tag.id))
    .where(eq(recipeTag.recipeId, recipeId));

  return {
    id: row.id,
    authorId: row.authorId,
    authorName: row.authorName,
    title: row.title,
    description: row.description,
    servings: row.servings,
    prepTime: row.prepTime,
    cookTime: row.cookTime,
    steps: row.steps,
    sourceUrl: row.sourceUrl,
    videoUrl: row.videoUrl,
    images,
    ingredients: ingredientRows.map((i) => ({
      ingredientName: i.ingredientName,
      quantity: i.quantity !== null ? Number(i.quantity) : null,
      unit: i.unit,
      note: i.note,
      group: i.group,
      alternative: i.alternative,
    })),
    categoryIds: categoryRows.map((c) => c.id),
    tags: tagRows.map((t) => t.name),
    reviewPending: row.reviewPending,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
