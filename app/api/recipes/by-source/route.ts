import { route } from "@/lib/api/route";
import { findRecipesBySource } from "@/lib/services/recipe";

/** Recipes already imported from a link, checked by the import box before it spends an import. */
export const GET = route({}, async ({ request }) => ({
  recipes: await findRecipesBySource(request.nextUrl.searchParams.get("url") ?? ""),
}));
