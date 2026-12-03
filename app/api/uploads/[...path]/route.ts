import { NextResponse } from "next/server";
import { HttpError, route } from "@/lib/api/route";
import { photoStore } from "@/lib/services/photo-store";

// Photos live in a private S3 bucket; this route is the only way to reach them. Who may read which
// key, the cache headers and the JPEG variant are the photo store's call (lib/services/photo-store.ts).
// Public: recipe photos are; the store asks `signedIn()` (a session lookup) only for members-only keys.
export const GET = route({ auth: "public" }, async ({ params, request, signedIn }) => {
  const path = params.path as unknown as string[]; // a catch-all segment: the one array param
  const result = await photoStore.read(path.join("/"), {
    signedIn,
    format: request.nextUrl.searchParams.get("format") === "jpeg" ? "jpeg" : undefined,
  });
  if (result.status === "not_found") throw new HttpError(404, "Não encontrado");
  if (result.status === "unauthorized") throw new HttpError(401, "Não autorizado");

  return new NextResponse(result.body as BodyInit, {
    headers: {
      "Content-Type": result.contentType,
      ...(result.contentLength !== undefined && { "Content-Length": String(result.contentLength) }),
      "Cache-Control": result.cacheControl,
    },
  });
});
