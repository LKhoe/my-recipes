import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { addPlaylist } from "@/lib/services/playlist";
import { parseYouTubePlaylistId } from "@/lib/youtube-utils";

const NOT_A_PLAYLIST = "Esse link não é de uma playlist do YouTube.";
const bodySchema = z.object({ url: z.string().max(2000) });

/** Registers a YouTube playlist (by its link) and stores its videos. */
export const POST = route(
  { body: bodySchema, bodyError: NOT_A_PLAYLIST, errorMessage: "Não foi possível cadastrar a playlist." },
  async ({ user, body }) => {
    const playlistId = parseYouTubePlaylistId(body.url.trim());
    if (!playlistId) throw new HttpError(400, NOT_A_PLAYLIST);

    const result = await addPlaylist(user.id, playlistId);
    return NextResponse.json(result, { status: result.existed ? 200 : 201 });
  },
);
