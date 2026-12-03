import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { cancelImportBatch, dismissImportBatch, retryImportBatch } from "@/lib/services/import-queue";

const bodySchema = z.object({ action: z.enum(["cancel", "retry", "dismiss"]) });

const ACTIONS = { cancel: cancelImportBatch, retry: retryImportBatch, dismiss: dismissImportBatch };

/** cancel: drop the videos not started yet; retry: queue failed ones again; dismiss: close it. */
export const POST = route({ body: bodySchema, bodyError: "Ação inválida." }, async ({ user, body, params }) => {
  const ok = await ACTIONS[body.action](user.id, params.id);
  if (!ok) throw new HttpError(404, "Importação não encontrada.");
  return { ok: true };
});
