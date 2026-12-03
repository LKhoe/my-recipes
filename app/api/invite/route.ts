import { cookies } from "next/headers";
import { z } from "zod";
import { HttpError, route } from "@/lib/api/route";
import { isInviteCodeRedeemable, PENDING_INVITE_COOKIE, PENDING_INVITE_COOKIE_MAX_AGE_SECONDS } from "@/lib/invite";

const INVALID = "Código de convite inválido ou já utilizado.";

// Called before the "Continue with Google" redirect on the sign-up page so the invite code
// survives as a cookie through the OAuth round trip. SameSite=Lax is required: Google's callback
// is a cross-site top-level GET, which a Strict cookie would not accompany. The
// databaseHooks.user.create hook in lib/auth.ts is the authoritative check; this endpoint is
// the UX-facing pre-validation. Public: the visitor has no account yet.
export const POST = route(
  { auth: "public", body: z.object({ code: z.string() }), bodyError: INVALID },
  async ({ body: { code } }) => {
    if (!(await isInviteCodeRedeemable(code))) throw new HttpError(400, INVALID);

    const cookieStore = await cookies();
    cookieStore.set(PENDING_INVITE_COOKIE, code, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: PENDING_INVITE_COOKIE_MAX_AGE_SECONDS,
      path: "/",
    });

    return { ok: true };
  },
);
