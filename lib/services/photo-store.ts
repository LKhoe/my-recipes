import { randomUUID } from "crypto";
import { and, eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { db } from "@/lib/db";
import { recipeCookPhoto, recipeImage } from "@/lib/db/schema";
import { MAX_PHOTOS_PER_RECIPE, MAX_UPLOAD_BYTES } from "@/lib/image-constants";
import { isExternalImageUrl, thumbnailPath } from "@/lib/image-url";
import { ImageValidationError, processImage } from "@/lib/services/image";
import { safeFetch } from "@/lib/services/safe-fetch";
import { isSafeObjectKey, s3Storage, type ObjectStorage } from "@/lib/services/storage";

// The photo store owns recipe photos (a recipe's own cover photos, public like the recipe pages)
// and cook photos (circle members' "I made this" pictures, for signed-in users only): their
// limits, their bucket keys, who may read them, and their DB rows. Callers hand it bytes or a URL
// and get rows back; nothing else builds a key or decides visibility. Recipe existence and
// soft-deletion are not its job (a soft-deleted recipe's photos stay and keep being served: see
// DECISIONS.md "Photo store").

export { ImageValidationError };

export type RecipePhoto = { id: string; path: string; order: number };
export type CookPhoto = { id: string; path: string };
export type PhotoUpload = { file: Buffer; mimeType: string };

/**
 * The only image host a recipe photo may point at instead of being downloaded: YouTube's thumbnail
 * CDN (the YouTube Data API's `thumbnails.high.url`, lib/services/youtube.ts; DECISIONS.md "Fix:
 * YouTube import uses the video thumbnail URL directly"). Server-side only.
 */
export const ALLOWED_EXTERNAL_IMAGE_HOSTS = ["i.ytimg.com"];

// ── Keys and visibility ─────────────────────────────────────────────────────────────────────────

export type Visibility = "public" | "members";

const recipePhotoKey = (recipeId: string) => `recipes/${recipeId}/${randomUUID()}.webp`;
const cookPhotoKey = (recipeId: string) => `recipes/${recipeId}/cooked/${randomUUID()}.webp`;

// A recipe's own photos and their thumbs sit right under `recipes/{recipeId}/`; anything deeper
// (cook photos under `recipes/{recipeId}/cooked/`) is the circle's. Read from the key so serving
// needs no DB lookup.
const PUBLIC_KEY = /^recipes\/[^/]+\/[^/]+$/;

/** Exported for tests. */
export function visibilityOf(key: string): Visibility {
  return PUBLIC_KEY.test(key) ? "public" : "members";
}

const CONTENT_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

// Keys are `<uuid>.webp` and never rewritten, so the bytes behind a URL never change: shared caches
// (Cloudflare) may keep public ones. Members-only photos stay private to the browser. A deleted
// photo can linger at the edge (DECISIONS.md Review 2026-11 O4).
const CACHE_CONTROL: Record<Visibility, string> = {
  public: "public, max-age=31536000, immutable",
  members: "private, max-age=31536000, immutable",
};

// ── Remote image fetch seam ─────────────────────────────────────────────────────────────────────

/** Downloads an image URL. Throws ImageValidationError when it can't. */
export type FetchRemoteImage = (url: URL) => Promise<{ body: Buffer; contentType: string }>;

const REMOTE_IMAGE_TIMEOUT_MS = 15_000;
// Some sites refuse requests without a browser-like User-Agent (403) or hotlinks without a Referer.
const REMOTE_IMAGE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; MyRecipesBot/1.0) recipe-import",
  Accept: "image/webp,image/jpeg,image/png,image/*;q=0.8",
};

/** Production adapter: `safeFetch` refuses internal addresses; same size ceiling as an upload. */
export const fetchRemoteImageSafely: FetchRemoteImage = async (url) => {
  let result;
  try {
    result = await safeFetch(url, {
      headers: { ...REMOTE_IMAGE_HEADERS, Referer: `${url.origin}/` },
      maxBytes: MAX_UPLOAD_BYTES,
      onOverflow: "error",
      timeoutMs: REMOTE_IMAGE_TIMEOUT_MS,
    });
  } catch {
    throw new ImageValidationError("Não foi possível buscar essa URL de imagem.");
  }
  if (!result.ok) throw new ImageValidationError("Não foi possível buscar essa URL de imagem.");
  const header = result.headers["content-type"];
  const declared = String((Array.isArray(header) ? header[0] : header) ?? "").split(";")[0].trim().toLowerCase();
  return { body: result.body, contentType: declared };
};

/** The real type of a downloaded image, from its first bytes: servers often send a wrong or generic one. */
export function sniffImageType(buffer: Buffer, declared: string): string {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return declared === "image/jpg" ? "image/jpeg" : declared;
}

// ── The store ───────────────────────────────────────────────────────────────────────────────────

export type ReadResult =
  | { status: "not_found" }
  | { status: "unauthorized" }
  | { status: "ok"; body: ReadableStream | Uint8Array; contentType: string; cacheControl: string; contentLength?: number };

export type ReadOptions = {
  /** Asked only for members-only keys, so serving a public photo costs no session lookup. */
  signedIn: () => boolean | Promise<boolean>;
  /** `"jpeg"`: the Echo Show's screens (lib/alexa/apl.ts) aren't documented to show WebP. Public keys only. */
  format?: "jpeg";
};

export function createPhotoStore({
  storage = s3Storage,
  fetchRemoteImage = fetchRemoteImageSafely,
}: { storage?: ObjectStorage; fetchRemoteImage?: FetchRemoteImage } = {}) {
  /** Renders the photo and its thumbnail and writes both; returns the key the DB row stores. */
  async function storeImage(key: string, upload: PhotoUpload): Promise<string> {
    const { full, thumb } = await processImage(upload.file, upload.mimeType);
    await Promise.all([storage.put(key, full, "image/webp"), storage.put(thumbnailPath(key), thumb, "image/webp")]);
    return key;
  }

  async function deleteFiles(path: string): Promise<void> {
    // An external photo is a URL, not an object of ours: nothing to remove.
    if (isExternalImageUrl(path)) return;
    await storage.delete([path, thumbnailPath(path)]);
  }

  /** Resolves a URL photo: an allowed CDN URL is kept as-is, anything else is downloaded. */
  async function resolveUrl(imageUrl: string): Promise<{ external: string } | { upload: PhotoUpload }> {
    let url: URL;
    try {
      url = new URL(imageUrl);
    } catch {
      throw new ImageValidationError("URL de imagem inválida.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new ImageValidationError("URL de imagem inválida.");
    }
    if (url.protocol === "https:" && ALLOWED_EXTERNAL_IMAGE_HOSTS.includes(url.hostname)) {
      return { external: url.href };
    }
    // Re-hosted: the source may go offline or block hotlinking.
    const { body, contentType } = await fetchRemoteImage(url);
    return { upload: { file: body, mimeType: sniffImageType(body, contentType) } };
  }

  return {
    /**
     * A recipe's own photo, from an upload or a URL (an import's photo, SPEC §4.6). At most
     * MAX_PHOTOS_PER_RECIPE; the count and the insert aren't atomic (DECISIONS.md "Photo store").
     * Throws ImageValidationError for anything the user can fix.
     */
    async addRecipePhoto(recipeId: string, input: PhotoUpload | { url: string }): Promise<RecipePhoto> {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(recipeImage)
        .where(eq(recipeImage.recipeId, recipeId));
      if (count >= MAX_PHOTOS_PER_RECIPE) {
        throw new ImageValidationError(`Uma receita pode ter no máximo ${MAX_PHOTOS_PER_RECIPE} fotos.`);
      }

      let path: string;
      if ("url" in input) {
        const resolved = await resolveUrl(input.url);
        path = "external" in resolved ? resolved.external : await storeImage(recipePhotoKey(recipeId), resolved.upload);
      } else {
        path = await storeImage(recipePhotoKey(recipeId), input);
      }

      const [created] = await db
        .insert(recipeImage)
        .values({ recipeId, path, order: count })
        .returning({ id: recipeImage.id, path: recipeImage.path, order: recipeImage.order });
      return created;
    },

    /** A circle member's "I made this" photo: at most MAX_PHOTOS_PER_RECIPE per member per recipe. */
    async addCookPhoto(recipeId: string, userId: string, upload: PhotoUpload): Promise<CookPhoto> {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(recipeCookPhoto)
        .where(and(eq(recipeCookPhoto.recipeId, recipeId), eq(recipeCookPhoto.userId, userId)));
      if (count >= MAX_PHOTOS_PER_RECIPE) {
        throw new ImageValidationError(`Você pode enviar no máximo ${MAX_PHOTOS_PER_RECIPE} fotos por receita.`);
      }

      const path = await storeImage(cookPhotoKey(recipeId), upload);
      const [created] = await db
        .insert(recipeCookPhoto)
        .values({ recipeId, userId, path })
        .returning({ id: recipeCookPhoto.id, path: recipeCookPhoto.path });
      return created;
    },

    /** Deletes the row and its files; `false` when the recipe has no such photo. */
    async removeRecipePhoto(recipeId: string, photoId: string): Promise<boolean> {
      const [deleted] = await db
        .delete(recipeImage)
        .where(and(eq(recipeImage.id, photoId), eq(recipeImage.recipeId, recipeId)))
        .returning({ path: recipeImage.path });
      if (!deleted) return false;
      await deleteFiles(deleted.path);
      return true;
    },

    /** Only the photo's own uploader can delete it; `false` otherwise or when it doesn't exist. */
    async removeCookPhoto(photoId: string, userId: string): Promise<boolean> {
      const [deleted] = await db
        .delete(recipeCookPhoto)
        .where(and(eq(recipeCookPhoto.id, photoId), eq(recipeCookPhoto.userId, userId)))
        .returning({ path: recipeCookPhoto.path });
      if (!deleted) return false;
      await deleteFiles(deleted.path);
      return true;
    },

    /** Serves a photo by key (`/api/uploads/{key}`), refusing members-only keys to visitors. */
    async read(key: string, { signedIn, format }: ReadOptions): Promise<ReadResult> {
      const contentType = CONTENT_TYPES[key.slice(key.lastIndexOf("."))];
      if (!isSafeObjectKey(key) || !contentType) return { status: "not_found" };

      const visibility = visibilityOf(key);
      if (visibility === "members" && !(await signedIn())) return { status: "unauthorized" };

      const object = await storage.get(key);
      if (!object) return { status: "not_found" };
      const cacheControl = CACHE_CONTROL[visibility];

      // Public only, so the conversion can't be run on the circle's photos.
      if (format === "jpeg" && visibility === "public" && contentType !== "image/jpeg") {
        const input = Buffer.from(await new Response(object.body).arrayBuffer());
        const jpeg = new Uint8Array(await sharp(input).jpeg({ quality: 82 }).toBuffer());
        return { status: "ok", body: jpeg, contentType: "image/jpeg", cacheControl, contentLength: jpeg.byteLength };
      }

      return { status: "ok", body: object.body, contentType, cacheControl, contentLength: object.contentLength };
    },
  };
}

export type PhotoStore = ReturnType<typeof createPhotoStore>;

/** The production store: S3 (Garage) and `safeFetch`. */
export const photoStore = createPhotoStore();
