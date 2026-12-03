import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { photoStore } from "@/lib/services/photo-store";

// Photos live in a private S3 bucket; this route is the only way to reach them. Who may read which
// key, the cache headers and the JPEG variant are the photo store's call (lib/services/photo-store.ts).
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const result = await photoStore.read(path.join("/"), {
    signedIn: async () => Boolean((await auth.api.getSession({ headers: await headers() }))?.user),
    format: new URL(request.url).searchParams.get("format") === "jpeg" ? "jpeg" : undefined,
  });
  if (result.status === "not_found") return NextResponse.json({ error: "Não encontrado" }, { status: 404 });
  if (result.status === "unauthorized") return NextResponse.json({ error: "Não autorizado" }, { status: 401 });

  return new NextResponse(result.body as BodyInit, {
    headers: {
      "Content-Type": result.contentType,
      ...(result.contentLength !== undefined && { "Content-Length": String(result.contentLength) }),
      "Cache-Control": result.cacheControl,
    },
  });
}
