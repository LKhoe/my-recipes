import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

// Photos live in an S3 bucket on local-infra's Garage (see DEPLOY.md), keyed by the same relative
// path the DB stores in `recipe_image.path` / `cook_photo.path`. Only the photo store
// (lib/services/photo-store.ts) decides keys and who may read them; this file is the storage
// adapter it writes through. The bucket is never public: /api/uploads streams objects.

declare global {
  var s3Client: S3Client | undefined;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured (photo storage, see .env.example).`);
  return value;
}

function bucket(): string {
  return requireEnv("S3_BUCKET");
}

function client(): S3Client {
  globalThis.s3Client ??= new S3Client({
    endpoint: requireEnv("S3_ENDPOINT"),
    region: process.env.S3_REGION || "garage",
    credentials: {
      accessKeyId: requireEnv("S3_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("S3_SECRET_ACCESS_KEY"),
    },
    // Garage serves buckets by path (http://localinfra-s3:3900/<bucket>/<key>), not by subdomain.
    forcePathStyle: true,
    // The SDK's default extra CRC checksums are an AWS addition other S3 servers may not all
    // accept; only send them when an operation requires one.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return globalThis.s3Client;
}

/** Rejects keys that could escape the uploads namespace when they come from a URL. */
export function isSafeObjectKey(key: string): boolean {
  return key.length > 0 && !key.startsWith("/") && !key.split("/").some((s) => s === "" || s === "." || s === "..");
}

export type StoredObject = { body: ReadableStream; contentLength?: number; contentType?: string };

/**
 * The photo bucket as the photo store and the backup see it. Two adapters: `s3Storage` (Garage in
 * production and local dev) and `createMemoryStorage()` (tests).
 */
export interface ObjectStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** `null` when the object doesn't exist. */
  get(key: string): Promise<StoredObject | null>;
  /** Deleting a key that doesn't exist is not an error (S3 semantics). */
  delete(keys: string[]): Promise<void>;
  list(prefix?: string): AsyncIterable<{ key: string; size: number }>;
}

export const s3Storage: ObjectStorage = {
  async put(key, body, contentType) {
    await client().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
  },

  async get(key) {
    try {
      const res = await client().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
      if (!res.Body) return null;
      return {
        body: res.Body.transformToWebStream(),
        contentLength: res.ContentLength,
        contentType: res.ContentType,
      };
    } catch (err) {
      if (err instanceof NoSuchKey) return null;
      throw err;
    }
  },

  async delete(keys) {
    if (keys.length === 0) return;
    await client().send(
      new DeleteObjectsCommand({
        Bucket: bucket(),
        Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
      }),
    );
  },

  async *list(prefix = "") {
    let ContinuationToken: string | undefined;
    do {
      const page = await client().send(
        new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken }),
      );
      for (const obj of page.Contents ?? []) {
        if (obj.Key) yield { key: obj.Key, size: obj.Size ?? 0 };
      }
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
  },
};

/** In-memory adapter for tests: same semantics as the bucket, plus a peek at what was written. */
export function createMemoryStorage(): ObjectStorage & {
  objects: Map<string, { body: Buffer; contentType: string }>;
} {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  return {
    objects,
    async put(key, body, contentType) {
      objects.set(key, { body: Buffer.from(body), contentType });
    },
    async get(key) {
      const stored = objects.get(key);
      if (!stored) return null;
      return {
        body: new Blob([new Uint8Array(stored.body)]).stream(),
        contentLength: stored.body.byteLength,
        contentType: stored.contentType,
      };
    },
    async delete(keys) {
      for (const key of keys) objects.delete(key);
    },
    async *list(prefix = "") {
      for (const [key, { body }] of objects) {
        if (key.startsWith(prefix)) yield { key, size: body.byteLength };
      }
    },
  };
}

/** Cheap reachability + credentials check for /api/health. */
export async function checkBucket(): Promise<void> {
  await client().send(new HeadBucketCommand({ Bucket: bucket() }));
}
