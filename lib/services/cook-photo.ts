import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { recipeCookPhoto, user } from "@/lib/db/schema";

export type CookPhotoView = {
  id: string;
  path: string;
  userId: string;
  userName: string | null;
  createdAt: string;
};

/**
 * Circle members' own "I made this" photos of the finished dish — a shared gallery (visible to
 * the whole circle, not private), distinct from the recipe's own cover photos. Not spec'd; see
 * DECISIONS.md "Feat: photos of the finished dish." Adding and removing them is the photo store's
 * job (lib/services/photo-store.ts).
 */
export async function listCookPhotos(recipeId: string): Promise<CookPhotoView[]> {
  const rows = await db
    .select({
      id: recipeCookPhoto.id,
      path: recipeCookPhoto.path,
      userId: recipeCookPhoto.userId,
      userName: user.name,
      createdAt: recipeCookPhoto.createdAt,
    })
    .from(recipeCookPhoto)
    .leftJoin(user, eq(recipeCookPhoto.userId, user.id))
    .where(eq(recipeCookPhoto.recipeId, recipeId))
    .orderBy(desc(recipeCookPhoto.createdAt));

  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}
