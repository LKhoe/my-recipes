import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { deletePlaylist, refreshPlaylist } from "@/lib/services/playlist";

const bodySchema = z.object({ action: z.literal("refresh") });

/** refresh: read the playlist again from YouTube, to pick up the videos added since. */
export const POST = route(
  { body: bodySchema, bodyError: "Ação inválida.", errorMessage: "Não foi possível atualizar a playlist." },
  async ({ user, params }) => {
    const result = await refreshPlaylist(user.id, params.id);
    if (!result) throw new HttpError(404, "Playlist não encontrada.");
    return result;
  },
);

/** Removes the playlist from the user's list; recipes already imported from it stay. */
export const DELETE = route({}, async ({ user, params }) => {
  if (!(await deletePlaylist(user.id, params.id))) throw new HttpError(404, "Playlist não encontrada.");
  return { ok: true };
});
