import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { recipeCookPhoto, recipeImage, user } from "@/lib/db/schema";
import { MAX_PHOTOS_PER_RECIPE } from "@/lib/image-constants";
import { thumbnailPath } from "@/lib/image-url";
import { createPhotoStore, ImageValidationError, sniffImageType, visibilityOf, type FetchRemoteImage } from "./photo-store";
import { createRecipe } from "./recipe";
import { createMemoryStorage } from "./storage";

// Integration test against the local dev database (like recipe.test.ts), with the in-memory
// storage adapter and a fake remote fetch: no S3, no network. Deleting the throwaway user cascades
// to its recipes and their photo rows.

let png: Buffer;
let storage: ReturnType<typeof createMemoryStorage>;
let fetchRemoteImage: ReturnType<typeof vi.fn<FetchRemoteImage>>;
let store: ReturnType<typeof createPhotoStore>;
let userId: string;
let otherUserId: string;

const stamp = Date.now();

async function newRecipe(): Promise<string> {
  const { id } = await createRecipe(userId, {
    title: `Teste photo store ${stamp}`,
    description: null,
    servings: 1,
    prepTime: null,
    cookTime: null,
    steps: [{ text: "Misture." }],
    ingredients: [],
    categoryIds: [],
    tags: [],
    sourceUrl: null,
    videoUrl: null,
  });
  return id;
}

const upload = () => ({ file: png, mimeType: "image/png" });

async function readAll(body: ReadableStream | Uint8Array): Promise<Buffer> {
  return Buffer.from(await new Response(body as BodyInit).arrayBuffer());
}

beforeAll(async () => {
  png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c96" } }).png().toBuffer();
  const [a, b] = await db
    .insert(user)
    .values([
      { email: `photo-store-${stamp}@example.com`, name: "Photo Store Test" },
      { email: `photo-store-other-${stamp}@example.com`, name: "Photo Store Other" },
    ])
    .returning({ id: user.id });
  userId = a.id;
  otherUserId = b.id;
});

afterAll(async () => {
  if (userId) await db.delete(user).where(eq(user.id, userId));
  if (otherUserId) await db.delete(user).where(eq(user.id, otherUserId));
});

beforeEach(() => {
  storage = createMemoryStorage();
  fetchRemoteImage = vi.fn<FetchRemoteImage>(async () => ({ body: png, contentType: "application/octet-stream" }));
  store = createPhotoStore({ storage, fetchRemoteImage });
});

describe("visibilityOf", () => {
  it("is public for a recipe's own photos and thumbs, members-only for cook photos and anything deeper", () => {
    expect(visibilityOf("recipes/r1/abc.webp")).toBe("public");
    expect(visibilityOf("recipes/r1/abc-thumb.webp")).toBe("public");
    expect(visibilityOf("recipes/r1/cooked/abc.webp")).toBe("members");
    expect(visibilityOf("recipes/r1/cooked/abc-thumb.webp")).toBe("members");
    expect(visibilityOf("other/abc.webp")).toBe("members");
  });
});

describe("addRecipePhoto", () => {
  it("stores an upload and its thumbnail under a public key, in order", async () => {
    const recipeId = await newRecipe();
    const first = await store.addRecipePhoto(recipeId, upload());
    const second = await store.addRecipePhoto(recipeId, upload());

    expect(first.path).toMatch(new RegExp(`^recipes/${recipeId}/[0-9a-f-]+\\.webp$`));
    expect([first.order, second.order]).toEqual([0, 1]);
    expect(visibilityOf(first.path)).toBe("public");
    expect([...storage.objects.keys()].sort()).toEqual(
      [first.path, thumbnailPath(first.path), second.path, thumbnailPath(second.path)].sort(),
    );
    expect(storage.objects.get(first.path)?.contentType).toBe("image/webp");
  });

  it("keeps a YouTube thumbnail as its URL, without fetching or storing anything", async () => {
    const recipeId = await newRecipe();
    const url = "https://i.ytimg.com/vi/abc123/hqdefault.jpg";
    const created = await store.addRecipePhoto(recipeId, { url });

    expect(created.path).toBe(url);
    expect(fetchRemoteImage).not.toHaveBeenCalled();
    expect(storage.objects.size).toBe(0);
  });

  it("downloads and re-hosts any other URL", async () => {
    const recipeId = await newRecipe();
    const created = await store.addRecipePhoto(recipeId, { url: "https://example.com/bolo.png" });

    expect(fetchRemoteImage).toHaveBeenCalledWith(new URL("https://example.com/bolo.png"));
    expect(created.path).toMatch(new RegExp(`^recipes/${recipeId}/[0-9a-f-]+\\.webp$`));
    expect(storage.objects.has(thumbnailPath(created.path))).toBe(true);
  });

  it("rejects a bad URL before fetching, and a fetch that isn't an image, without a row", async () => {
    const recipeId = await newRecipe();
    await expect(store.addRecipePhoto(recipeId, { url: "not a url" })).rejects.toThrow(ImageValidationError);
    await expect(store.addRecipePhoto(recipeId, { url: "file:///etc/passwd" })).rejects.toThrow(ImageValidationError);
    expect(fetchRemoteImage).not.toHaveBeenCalled();

    fetchRemoteImage.mockResolvedValueOnce({ body: Buffer.from("<html>"), contentType: "text/html" });
    await expect(store.addRecipePhoto(recipeId, { url: "https://example.com/page" })).rejects.toThrow(
      ImageValidationError,
    );
    fetchRemoteImage.mockRejectedValueOnce(new ImageValidationError("Não foi possível buscar essa URL de imagem."));
    await expect(store.addRecipePhoto(recipeId, { url: "https://example.com/404.jpg" })).rejects.toThrow(
      ImageValidationError,
    );

    expect(await db.select().from(recipeImage).where(eq(recipeImage.recipeId, recipeId))).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });

  it(`refuses more than ${MAX_PHOTOS_PER_RECIPE} photos per recipe`, async () => {
    const recipeId = await newRecipe();
    for (let i = 0; i < MAX_PHOTOS_PER_RECIPE; i++) {
      await store.addRecipePhoto(recipeId, { url: `https://i.ytimg.com/vi/v${i}/hqdefault.jpg` });
    }
    await expect(store.addRecipePhoto(recipeId, upload())).rejects.toThrow(ImageValidationError);
    await expect(store.addRecipePhoto(recipeId, { url: "https://i.ytimg.com/vi/x/hqdefault.jpg" })).rejects.toThrow(
      ImageValidationError,
    );
  });
});

describe("addCookPhoto", () => {
  it("writes every key (photo and thumb) as members-only", async () => {
    const recipeId = await newRecipe();
    const created = await store.addCookPhoto(recipeId, userId, upload());

    expect(created.path).toMatch(new RegExp(`^recipes/${recipeId}/cooked/[0-9a-f-]+\\.webp$`));
    expect(storage.objects.size).toBe(2);
    for (const key of storage.objects.keys()) expect(visibilityOf(key)).toBe("members");
  });

  it(`refuses more than ${MAX_PHOTOS_PER_RECIPE} per member per recipe, counted per member`, async () => {
    const recipeId = await newRecipe();
    for (let i = 0; i < MAX_PHOTOS_PER_RECIPE; i++) await store.addCookPhoto(recipeId, userId, upload());

    await expect(store.addCookPhoto(recipeId, userId, upload())).rejects.toThrow(ImageValidationError);
    await expect(store.addCookPhoto(recipeId, otherUserId, upload())).resolves.toMatchObject({ id: expect.any(String) });
  });
});

describe("removeRecipePhoto", () => {
  it("deletes the row and both files", async () => {
    const recipeId = await newRecipe();
    const created = await store.addRecipePhoto(recipeId, upload());

    expect(await store.removeRecipePhoto(recipeId, created.id)).toBe(true);
    expect(await db.select().from(recipeImage).where(eq(recipeImage.id, created.id))).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });

  it("removes an external photo's row without touching storage, and refuses another recipe's photo", async () => {
    const recipeId = await newRecipe();
    const otherRecipeId = await newRecipe();
    const external = await store.addRecipePhoto(recipeId, { url: "https://i.ytimg.com/vi/abc/hqdefault.jpg" });
    const kept = await store.addRecipePhoto(otherRecipeId, upload());
    const del = vi.spyOn(storage, "delete");

    expect(await store.removeRecipePhoto(recipeId, kept.id)).toBe(false);
    expect(await store.removeRecipePhoto(recipeId, external.id)).toBe(true);
    expect(del).not.toHaveBeenCalled();
    expect(storage.objects.has(kept.path)).toBe(true);
  });
});

describe("removeCookPhoto", () => {
  it("lets only the uploader delete, removing the row and both files", async () => {
    const recipeId = await newRecipe();
    const created = await store.addCookPhoto(recipeId, userId, upload());

    expect(await store.removeCookPhoto(created.id, otherUserId)).toBe(false);
    expect(storage.objects.size).toBe(2);

    expect(await store.removeCookPhoto(created.id, userId)).toBe(true);
    expect(await db.select().from(recipeCookPhoto).where(eq(recipeCookPhoto.id, created.id))).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });
});

describe("read", () => {
  const visitor = { signedIn: () => false };
  const member = { signedIn: () => true };

  it("serves a public photo to a visitor with a shared-cache header, without asking about the session", async () => {
    const recipeId = await newRecipe();
    const { path } = await store.addRecipePhoto(recipeId, upload());
    const signedIn = vi.fn(() => false);

    const result = await store.read(path, { signedIn });
    expect(signedIn).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "ok",
      contentType: "image/webp",
      cacheControl: "public, max-age=31536000, immutable",
      contentLength: storage.objects.get(path)!.body.byteLength,
    });
  });

  it("refuses a cook photo to a visitor and serves it privately to a member", async () => {
    const recipeId = await newRecipe();
    const { path } = await store.addCookPhoto(recipeId, userId, upload());

    expect(await store.read(path, visitor)).toEqual({ status: "unauthorized" });
    expect(await store.read(thumbnailPath(path), visitor)).toEqual({ status: "unauthorized" });
    expect(await store.read(path, member)).toMatchObject({
      status: "ok",
      contentType: "image/webp",
      cacheControl: "private, max-age=31536000, immutable",
    });
  });

  it("converts to JPEG for public keys only", async () => {
    const recipeId = await newRecipe();
    const recipePhoto = await store.addRecipePhoto(recipeId, upload());
    const cookPhoto = await store.addCookPhoto(recipeId, userId, upload());

    const jpeg = await store.read(thumbnailPath(recipePhoto.path), { ...visitor, format: "jpeg" });
    if (jpeg.status !== "ok") throw new Error(jpeg.status);
    const bytes = await readAll(jpeg.body);
    expect(jpeg.contentType).toBe("image/jpeg");
    expect(jpeg.contentLength).toBe(bytes.byteLength);
    expect(sniffImageType(bytes, "")).toBe("image/jpeg");

    const cook = await store.read(cookPhoto.path, { ...member, format: "jpeg" });
    if (cook.status !== "ok") throw new Error(cook.status);
    expect(cook.contentType).toBe("image/webp");
    expect(sniffImageType(await readAll(cook.body), "")).toBe("image/webp");
  });

  it("is not found for a missing object, an unsafe key or an unknown extension", async () => {
    expect(await store.read("recipes/r1/missing.webp", member)).toEqual({ status: "not_found" });
    expect(await store.read("recipes/../secret.webp", member)).toEqual({ status: "not_found" });
    expect(await store.read("recipes/r1/notes.txt", member)).toEqual({ status: "not_found" });
  });
});
