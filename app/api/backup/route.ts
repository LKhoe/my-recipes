import { NextResponse } from "next/server";
import { Readable } from "stream";
import { route } from "@/lib/api/route";
import { createBackupStream } from "@/lib/services/backup";
import { formatDateISO } from "@/lib/date-utils";

// A large photo library + dump can take a while to stream through pg_dump/tar/gzip.
export const maxDuration = 300;

export const GET = route({}, ({ user }) => {
  // SPEC §4.9: "exports are logged".
  // The user id, not the email: container logs are no place for personal data.
  console.log(`[backup] Export requested by user ${user.id} at ${new Date().toISOString()}`);

  const webStream = Readable.toWeb(createBackupStream() as Readable) as ReadableStream;
  const date = formatDateISO(new Date());

  return new NextResponse(webStream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="my-recipes-backup-${date}.tar.gz"`,
    },
  });
});
