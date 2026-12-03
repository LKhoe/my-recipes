// The Echo's "Silenciar" button: the skill answers on screen only. It sits in the kitchen_state row
// so it holds the next time the skill is opened, but it is not part of the kitchen session.
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { kitchenState, SINGLETON_KITCHEN_STATE_ID } from "@/lib/db/schema";

/** False until someone mutes it. */
export async function getAlexaMuted(): Promise<boolean> {
  const [row] = await db
    .select({ alexaMuted: kitchenState.alexaMuted })
    .from(kitchenState)
    .where(eq(kitchenState.id, SINGLETON_KITCHEN_STATE_ID))
    .limit(1);
  return row?.alexaMuted ?? false;
}

export async function setAlexaMuted(muted: boolean): Promise<void> {
  await db
    .insert(kitchenState)
    .values({ id: SINGLETON_KITCHEN_STATE_ID, alexaMuted: muted, updatedAt: new Date() })
    .onConflictDoUpdate({ target: kitchenState.id, set: { alexaMuted: muted } });
}
