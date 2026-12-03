import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/api/route";
import { DEFAULT_LLM_TIER, LLM_TIERS } from "@/lib/llm-tiers";
import {
  createImportBatch,
  getImportQueuePause,
  listImportBatches,
  MAX_BATCH_VIDEOS,
} from "@/lib/services/import-queue";

const bodySchema = z.object({
  title: z.string().max(300).nullable().default(null),
  tier: z.enum(LLM_TIERS).default(DEFAULT_LLM_TIER),
  videos: z
    .array(
      z.object({
        videoId: z.string().regex(/^[\w-]{6,20}$/),
        title: z.string().max(300),
        thumbnailUrl: z.string().url().nullable(),
      }),
    )
    .min(1)
    .max(MAX_BATCH_VIDEOS),
});

/**
 * The progress popup's data: the user's open batches with each video's status, and when the queue
 * resumes if it's paused because YouTube blocked the captions.
 */
export const GET = route({}, async ({ user }) => ({
  batches: await listImportBatches(user.id),
  pausedUntil: await getImportQueuePause(),
}));

/** Queues the videos picked from a playlist; the server imports them one by one. */
export const POST = route(
  { body: bodySchema, bodyError: "Escolha ao menos um vídeo para importar." },
  async ({ user, body }) => NextResponse.json(await createImportBatch(user.id, body), { status: 201 }),
);
