import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { setVideoIgnored } from "@/lib/services/playlist";

const bodySchema = z.object({ ignored: z.boolean() });

/** "Ignorar" / "Não ignorar" a video of a saved playlist. */
export const PATCH = route({ body: bodySchema, bodyError: "Dados inválidos." }, async ({ user, body, params }) => {
  if (!(await setVideoIgnored(user.id, params.id, params.videoId, body.ignored))) {
    throw new HttpError(404, "Vídeo não encontrado.");
  }
  return { ok: true };
});
