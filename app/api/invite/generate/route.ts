import { route } from "@/lib/api/route";
import { db } from "@/lib/db";
import { inviteCode } from "@/lib/db/schema";
import { generateInviteCode } from "@/lib/invite";

// Any authenticated circle member can mint a single-use invite code for someone new (SPEC §3).
export const POST = route({}, async ({ user }) => {
  const code = generateInviteCode();
  await db.insert(inviteCode).values({ code, createdByUserId: user.id });
  return { code };
});
