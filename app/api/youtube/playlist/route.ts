import { HttpError, route } from "@/lib/api/route";
import { listQueuedVideoIds } from "@/lib/services/import-queue";
import { mapRecipesBySource } from "@/lib/services/recipe";
import { fetchPlaylist } from "@/lib/services/youtube";
import { sourceKey } from "@/lib/source-url";
import { parseYouTubePlaylistId, youTubeWatchUrl } from "@/lib/youtube-utils";

/** A playlist's videos for the import picker, each with the recipe already made from it, if any. */
export const GET = route({ errorMessage: "Não foi possível carregar a playlist." }, async ({ user, request }) => {
  const playlistId = parseYouTubePlaylistId(request.nextUrl.searchParams.get("url") ?? "");
  if (!playlistId) throw new HttpError(400, "Esse link não é de uma playlist do YouTube.");

  const [playlist, bySource, queued] = await Promise.all([
    fetchPlaylist(playlistId),
    mapRecipesBySource(),
    listQueuedVideoIds(user.id),
  ]);
  return {
    ...playlist,
    videos: playlist.videos.map((v) => ({
      ...v,
      // The newest recipe made from this video (by any member), if any.
      existingRecipe: bySource.get(sourceKey(youTubeWatchUrl(v.videoId))!)?.[0] ?? null,
      queued: queued.has(v.videoId),
    })),
  };
});
