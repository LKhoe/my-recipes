import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { recipeImage, user } from "@/lib/db/schema";
import {
  countPendingReview,
  createRecipe,
  findRecipesBySource,
  getRecipeById,
  listRecipes,
  markRecipeReviewed,
  searchRecipesByTitle,
  softDeleteRecipe,
  updateRecipe,
} from "./recipe";
import { createPhotoStore, type FetchRemoteImage } from "./photo-store";
import { createMemoryStorage } from "./storage";
import { generateShoppingList, getLatestShoppingList } from "./shopping-list";

// Integration test — hits the real dev database (per this project's convention: verify against
// real data, not just mocks). Requires `docker compose up -d postgres` and a migrated DATABASE_URL,
// same as running the app itself. The recipe.authorId -> user.id FK cascades onDelete, so
// deleting the throwaway user in afterAll cleans up its recipe/recipeIngredient rows too.
describe("createRecipe unit normalization", () => {
  const testEmail = `unit-normalization-test-${Date.now()}@example.com`;
  let userId: string;

  afterAll(async () => {
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  it("normalizes raw unit variants through the alias table on save (SPEC bug: recipe.ts previously stored units as-typed)", async () => {
    const [created] = await db
      .insert(user)
      .values({ email: testEmail, name: "Unit Normalization Test" })
      .returning({ id: user.id });
    userId = created.id;

    const { id: recipeId } = await createRecipe(userId, {
      title: "Teste de normalização de unidade",
      description: null,
      servings: 4,
      prepTime: null,
      cookTime: null,
      steps: [{ text: "Misture tudo." }],
      ingredients: [
        { ingredientName: "açúcar", quantity: 2, unit: "colher de sopa", note: null },
        { ingredientName: "queijo", quantity: 3, unit: "fatias", note: null },
        { ingredientName: "sal", quantity: null, unit: null, note: "a gosto" },
      ],
      categoryIds: [],
      tags: [],
      sourceUrl: null,
      videoUrl: null,
    });

    const recipe = await getRecipeById(recipeId);
    expect(recipe).not.toBeNull();

    const acucar = recipe!.ingredients.find((i) => i.ingredientName === "açúcar");
    const queijo = recipe!.ingredients.find((i) => i.ingredientName === "queijo");
    const sal = recipe!.ingredients.find((i) => i.ingredientName === "sal");

    expect(acucar?.unit).toBe("csp");
    expect(queijo?.unit).toBe("fatia");
    expect(sal?.unit).toBeNull();
  });
});

describe("listRecipes accent-insensitive search", () => {
  const testEmail = `accent-search-test-${Date.now()}@example.com`;
  let userId: string;

  afterAll(async () => {
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  it("finds a recipe by title even when the query drops diacritics (bug: plain ILIKE missed 'salmao' vs 'Salmão')", async () => {
    const [created] = await db
      .insert(user)
      .values({ email: testEmail, name: "Accent Search Test" })
      .returning({ id: user.id });
    userId = created.id;

    const uniqueTitle = `Salmão de teste ${Date.now()}`;
    await createRecipe(userId, {
      title: uniqueTitle,
      description: null,
      servings: 2,
      prepTime: null,
      cookTime: null,
      steps: [{ text: "Asse." }],
      ingredients: [],
      categoryIds: [],
      tags: [],
      sourceUrl: null,
      videoUrl: null,
    });

    const withoutAccent = uniqueTitle.replace("ã", "a");
    const results = await listRecipes({ q: withoutAccent });

    expect(results.some((r) => r.title === uniqueTitle)).toBe(true);
  });
});

describe("fuzzy title search (web list and Alexa share it)", () => {
  const stamp = Date.now();
  const dish = `cenourete${stamp.toString(36).replace(/\d/g, "")}`;
  let userId: string;

  afterAll(async () => {
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  it("matches partial names, dropped accents, other case and a typo; exact first; escapes wildcards", async () => {
    const [created] = await db
      .insert(user)
      .values({ email: `fuzzy-search-${stamp}@example.com`, name: "Fuzzy" })
      .returning({ id: user.id });
    userId = created.id;
    const base = {
      description: null, servings: null, prepTime: null, cookTime: null, steps: [{ text: "Asse." }],
      ingredients: [], categoryIds: [], tags: [], sourceUrl: null, videoUrl: null,
    };
    const { id: plain } = await createRecipe(userId, { ...base, title: `Bolo de ${dish}` });
    const { id: coated } = await createRecipe(userId, { ...base, title: `Bolo de ${dish} com cobertura de chocolate` });
    await createRecipe(userId, { ...base, title: "Pão de queijo mineiro" });

    // Partial name, upper case: exact/prefix before longer titles; both found.
    const partial = await listRecipes({ q: `BOLO DE ${dish.toUpperCase()}` });
    expect(partial.map((r) => r.id).slice(0, 2)).toEqual([plain, coated]);

    // Accents dropped on the stored side: query typed with them still matches.
    const accented = await listRecipes({ q: "pão de queijo" });
    expect(accented.some((r) => r.title === "Pão de queijo mineiro")).toBe(true);
    expect((await listRecipes({ q: "PAO DE QUEIJO MINEIRO" })).some((r) => r.title === "Pão de queijo mineiro")).toBe(true);

    // A transcription error and an extra word.
    const typo = await searchRecipesByTitle(`bolo de ${dish.replace("cenourete", "cenorete")}`);
    expect(typo.map((m) => m.id)).toContain(plain);
    expect(typo[0].score).toBeGreaterThan(0.35);

    // The web list and the skill return the same recipes for the same words.
    const web = (await listRecipes({ q: `bolo de ${dish}` })).map((r) => r.id).sort();
    const alexa = (await searchRecipesByTitle(`bolo de ${dish}`, 50)).map((r) => r.id).sort();
    expect(alexa).toEqual(expect.arrayContaining([plain, coated]));
    expect(web).toEqual(expect.arrayContaining([plain, coated]));

    // LIKE wildcards in the query are literal, and a very long query is capped, not an error.
    expect(await searchRecipesByTitle("%")).toEqual([]);
    expect(await searchRecipesByTitle("a".repeat(5000))).toEqual([]);
    expect(await listRecipes({ q: "_".repeat(300) })).toEqual([]);
  });
});

describe("ingredient sections", () => {
  const testEmail = `ingredient-sections-test-${Date.now()}@example.com`;
  let userId: string;

  afterAll(async () => {
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  it("round-trips each ingredient's section, and the shopping list still merges across sections", async () => {
    const [created] = await db
      .insert(user)
      .values({ email: testEmail, name: "Ingredient Sections Test" })
      .returning({ id: user.id });
    userId = created.id;

    const { id: recipeId } = await createRecipe(userId, {
      title: "Risoto com caldo caseiro",
      description: null,
      servings: 4,
      prepTime: null,
      cookTime: null,
      steps: [{ text: "Faça o caldo." }, { text: "Faça o risoto." }],
      ingredients: [
        { ingredientName: "cebola", quantity: 1, unit: "unidade", note: null, group: "CALDO:" },
        { ingredientName: "cenoura", quantity: 1, unit: "unidade", note: null, group: "Caldo" },
        { ingredientName: "cebola", quantity: 0.5, unit: "unidade", note: "picada", group: "Risoto" },
        { ingredientName: "sal", quantity: null, unit: null, note: "a gosto", group: "  " },
      ],
      categoryIds: [],
      tags: [],
      sourceUrl: null,
      videoUrl: null,
    });

    const recipe = await getRecipeById(recipeId);
    expect(recipe!.ingredients.map((i) => [i.group, i.ingredientName, i.quantity])).toEqual([
      ["Caldo", "cebola", 1],
      ["Caldo", "cenoura", 1],
      ["Risoto", "cebola", 0.5],
      [null, "sal", null],
    ]);

    const { id: listId } = await generateShoppingList(userId, [recipeId]);
    const list = await getLatestShoppingList(userId);
    expect(list!.id).toBe(listId);
    const cebola = list!.items.filter((i) => i.name === "cebola");
    expect(cebola).toHaveLength(1);
    expect(cebola[0].quantity).toBe(1.5);
  });
});

describe("ingredient alternatives and review", () => {
  const stamp = Date.now();
  const userIds: string[] = [];

  afterAll(async () => {
    for (const id of userIds) await db.delete(user).where(eq(user.id, id));
  });

  async function makeUser(label: string) {
    const [created] = await db
      .insert(user)
      .values({ email: `${label}-${stamp}@example.com`, name: label })
      .returning({ id: user.id });
    userIds.push(created.id);
    return created.id;
  }

  const baseInput = {
    description: null,
    servings: 4,
    prepTime: null,
    cookTime: null,
    steps: [{ text: "Misture." }],
    categoryIds: [],
    tags: [],
    sourceUrl: "https://example.com/bolo",
    videoUrl: null,
  };

  it("keeps 'or' options after their ingredient, never buys them, and clears a flag with nothing above", async () => {
    const userId = await makeUser("alternatives-test");
    const { id: recipeId } = await createRecipe(userId, {
      ...baseInput,
      title: "Bolo com alternativas",
      ingredients: [
        { ingredientName: "fermento", quantity: 1, unit: "csp", note: null, alternative: true },
        { ingredientName: "manteiga", quantity: 100, unit: "g", note: null },
        { ingredientName: "margarina", quantity: 100, unit: "g", note: null, alternative: true },
        { ingredientName: "ovo", quantity: 2, unit: "unidade", note: null, group: "Cobertura", alternative: true },
      ],
    });

    const recipe = await getRecipeById(recipeId);
    expect(recipe!.ingredients.map((i) => [i.ingredientName, i.alternative])).toEqual([
      ["fermento", false],
      ["manteiga", false],
      ["margarina", true],
      ["ovo", false],
    ]);

    await generateShoppingList(userId, [recipeId]);
    const list = await getLatestShoppingList(userId);
    expect(list!.items.map((i) => i.name).sort()).toEqual(["fermento", "manteiga", "ovo"]);
  });

  it("saves an import as pending review, and only its author can mark it reviewed", async () => {
    const authorId = await makeUser("review-author");
    const otherId = await makeUser("review-other");
    const input = { ...baseInput, title: "Pudim importado", ingredients: [] };
    const { id: recipeId } = await createRecipe(authorId, input, { reviewPending: true });

    expect((await getRecipeById(recipeId))!.reviewPending).toBe(true);
    expect(await countPendingReview(authorId)).toBe(1);
    expect((await listRecipes({ pendingReviewFor: authorId })).map((r) => r.id)).toEqual([recipeId]);
    expect(await listRecipes({ pendingReviewFor: otherId })).toEqual([]);

    expect(await markRecipeReviewed(recipeId, otherId)).toBe(false);
    expect((await getRecipeById(recipeId))!.reviewPending).toBe(true);

    // An edit without the flag leaves it pending; the author's markReviewed clears it.
    await updateRecipe(recipeId, input);
    expect((await getRecipeById(recipeId))!.reviewPending).toBe(true);
    await updateRecipe(recipeId, input, { markReviewed: true });
    expect((await getRecipeById(recipeId))!.reviewPending).toBe(false);
    expect(await countPendingReview(authorId)).toBe(0);

    const { id: second } = await createRecipe(authorId, input, { reviewPending: true });
    expect(await markRecipeReviewed(second, authorId)).toBe(true);
    expect((await getRecipeById(second))!.reviewPending).toBe(false);
  });
});

describe("findRecipesBySource", () => {
  const stamp = Date.now();
  let userId: string;

  afterAll(async () => {
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  it("finds a recipe by its page or video however the link is written, and skips deleted ones", async () => {
    const [created] = await db
      .insert(user)
      .values({ email: `by-source-${stamp}@example.com`, name: "Fonte" })
      .returning({ id: user.id });
    userId = created.id;
    const video = `v${String(stamp).slice(-10)}`;
    const base = {
      description: null,
      servings: null,
      prepTime: null,
      cookTime: null,
      steps: [],
      ingredients: [],
      categoryIds: [],
      tags: [],
    };
    const { id: fromVideo } = await createRecipe(userId, {
      ...base,
      title: "Do vídeo",
      sourceUrl: `https://www.youtube.com/watch?v=${video}`,
      videoUrl: `https://www.youtube.com/watch?v=${video}`,
    });
    const { id: fromPage } = await createRecipe(userId, {
      ...base,
      title: "Da página",
      sourceUrl: `https://www.site-${stamp}.com.br/receita/pudim/`,
      videoUrl: null,
    });

    expect(await findRecipesBySource(`https://youtu.be/${video}?t=12`)).toEqual([
      { id: fromVideo, title: "Do vídeo", authorName: "Fonte" },
    ]);
    expect((await findRecipesBySource(`http://site-${stamp}.com.br/receita/pudim?utm_source=x`)).map((r) => r.id)).toEqual([
      fromPage,
    ]);
    expect(await findRecipesBySource(`https://site-${stamp}.com.br/receita/bolo`)).toEqual([]);
    expect(await findRecipesBySource("não é um link")).toEqual([]);

    await softDeleteRecipe(fromPage, userId);
    expect(await findRecipesBySource(`https://site-${stamp}.com.br/receita/pudim`)).toEqual([]);
  });
});

describe("searchRecipesByTitle", () => {
  const stamp = Date.now();
  // A made-up dish word, so the dev database's own recipes never match.
  const dish = `zimbrolete${stamp.toString(36).replace(/\d/g, "")}`;
  let userId: string;

  afterAll(async () => {
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  it("ranks recipes with a method, then the exact title, then the rest; skips deleted ones; survives a typo", async () => {
    const [created] = await db
      .insert(user)
      .values({ email: `title-search-${stamp}@example.com`, name: "Busca" })
      .returning({ id: user.id });
    userId = created.id;

    const base = {
      description: null,
      servings: null,
      prepTime: null,
      cookTime: null,
      ingredients: [],
      categoryIds: [],
      tags: [],
      sourceUrl: null,
      videoUrl: null,
    };
    const withSteps = { ...base, steps: [{ text: "Misture." }] };
    const { id: noMethod } = await createRecipe(userId, { ...base, steps: [], title: `Torta ${dish} sem preparo` });
    const { id: lemon } = await createRecipe(userId, { ...withSteps, title: `Torta ${dish} de limão` });
    const { id: exact } = await createRecipe(userId, { ...withSteps, title: `Torta ${dish}` });
    const { id: deleted } = await createRecipe(userId, { ...withSteps, title: `Torta ${dish} antiga` });
    await softDeleteRecipe(deleted, userId);

    await db.insert(recipeImage).values([
      { recipeId: lemon, path: `recipes/${lemon}/b.webp`, order: 1 },
      { recipeId: lemon, path: `recipes/${lemon}/a.webp`, order: 0 },
    ]);

    const results = await searchRecipesByTitle(`torta ${dish}`);
    expect(results.map((r) => r.id)).toEqual([exact, lemon, noMethod]);
    expect(results[2].hasSteps).toBe(false);
    // Each recipe's own first photo (bug: a correlated subquery compared the image with itself).
    expect(results.map((r) => r.imagePath)).toEqual([null, `recipes/${lemon}/a.webp`, null]);

    // One letter misheard, accents aside.
    const typo = await searchRecipesByTitle(`torta ${dish.replace("zimbro", "zinbro")} de limao`);
    expect(typo[0]?.id).toBe(lemon);

    expect(await searchRecipesByTitle("   ")).toEqual([]);
  });
});

// The photo store with in-memory storage and a fake fetch: no S3, no network.
describe("createRecipe cover photo", () => {
  const stamp = Date.now();
  let userId: string;
  let png: Buffer;
  let storage: ReturnType<typeof createMemoryStorage>;
  let fetchRemoteImage: ReturnType<typeof vi.fn<FetchRemoteImage>>;
  let photoStore: ReturnType<typeof createPhotoStore>;

  const input = {
    title: `Teste capa ${stamp}`,
    description: null,
    servings: 2,
    prepTime: null,
    cookTime: null,
    steps: [{ text: "Asse." }],
    ingredients: [],
    categoryIds: [],
    tags: [],
    sourceUrl: "https://example.com/bolo",
    videoUrl: null,
  };

  beforeAll(async () => {
    png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c96" } }).png().toBuffer();
    const [created] = await db
      .insert(user)
      .values({ email: `recipe-cover-${stamp}@example.com`, name: "Recipe Cover Test" })
      .returning({ id: user.id });
    userId = created.id;
  });

  afterAll(async () => {
    if (userId) await db.delete(user).where(eq(user.id, userId));
  });

  beforeEach(() => {
    storage = createMemoryStorage();
    fetchRemoteImage = vi.fn<FetchRemoteImage>(async () => ({ body: png, contentType: "image/png" }));
    photoStore = createPhotoStore({ storage, fetchRemoteImage });
  });

  it("keeps a YouTube thumbnail as its URL, as photo 0, without downloading it", async () => {
    const coverUrl = "https://i.ytimg.com/vi/aaaaaaaaaa1/hqdefault.jpg";
    const created = await createRecipe(userId, input, { coverUrl }, { photoStore });

    expect(created.coverAttached).toBe(true);
    expect(fetchRemoteImage).not.toHaveBeenCalled();
    const recipe = await getRecipeById(created.id);
    expect(recipe!.images).toEqual([expect.objectContaining({ path: coverUrl, order: 0 })]);
  });

  it("re-hosts a page's photo in the bucket", async () => {
    const created = await createRecipe(userId, input, { coverUrl: "https://example.com/bolo.png" }, { photoStore });

    expect(created.coverAttached).toBe(true);
    expect(fetchRemoteImage).toHaveBeenCalledWith(new URL("https://example.com/bolo.png"));
    const [image] = (await getRecipeById(created.id))!.images;
    expect(image.order).toBe(0);
    expect(image.path).toMatch(new RegExp(`^recipes/${created.id}/[^/]+\\.webp$`));
    expect(storage.objects.has(image.path)).toBe(true);
  });

  it("keeps the recipe without a photo when the cover can't be fetched", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchRemoteImage.mockRejectedValueOnce(new Error("Não foi possível buscar essa URL de imagem."));

    const created = await createRecipe(userId, input, { coverUrl: "https://example.com/gone.jpg" }, { photoStore });

    expect(created.coverAttached).toBe(false);
    const recipe = await getRecipeById(created.id);
    expect(recipe).toMatchObject({ title: input.title, images: [] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cover not attached"), expect.any(String));
    warn.mockRestore();
  });

  it("attaches nothing when no cover is asked for", async () => {
    const addRecipePhoto = vi.fn();
    const created = await createRecipe(userId, input, {}, { photoStore: { addRecipePhoto } });

    expect(created).toEqual({ id: expect.any(String), coverAttached: true });
    expect(addRecipePhoto).not.toHaveBeenCalled();
  });
});
