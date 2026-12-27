import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Attachment, Store } from "../store/types.js";

/** Where a file goes: the browser PUTs exactly these bytes there with these headers. */
export interface UploadTarget {
  url: string;
  headers: Record<string, string>;
}

/**
 * Where attachment bytes live. Browsers upload straight to `uploadTarget`
 * and fetch through /api/files/:id, which checks chat membership first.
 */
export interface FileStorage {
  readonly kind: "database" | "s3";
  /** Largest file accepted, in bytes. */
  readonly maxBytes: number;
  /** Extra origins the browser talks to (for the Content-Security-Policy). */
  readonly origins: string[];
  uploadTarget(a: Attachment): Promise<UploadTarget>;
  /** Whether the bytes have arrived (for direct-to-S3 uploads the server never sees). */
  hasFile(a: Attachment): Promise<boolean>;
  /** Either the bytes, or a short-lived URL to redirect to. */
  download(a: Attachment): Promise<{ bytes: Uint8Array } | { redirect: string } | null>;
  remove(a: Attachment): Promise<void>;
}

/**
 * Keeps files in Postgres (or memory in tests). No extra account needed,
 * which suits a free demo deploy; files go through the app server.
 */
export class DatabaseStorage implements FileStorage {
  readonly kind = "database";
  readonly origins: string[] = [];
  constructor(
    private store: Store,
    readonly maxBytes = 5 * 1024 * 1024,
  ) {}

  async uploadTarget(a: Attachment) {
    return { url: `/api/uploads/${a.id}`, headers: { "content-type": a.contentType } };
  }

  async hasFile(a: Attachment) {
    return a.uploadedAt !== null;
  }

  async download(a: Attachment) {
    const bytes = await this.store.getBlob(a.id);
    return bytes ? { bytes } : null;
  }

  async remove() {
    // The blob row is deleted with the attachment row (ON DELETE CASCADE).
  }
}

export interface S3Options {
  bucket: string;
  region: string;
  /** For R2, MinIO and other S3-compatible services. */
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  maxBytes?: number;
}

/**
 * S3 or any S3-compatible store (Cloudflare R2, MinIO). Browsers upload with
 * a presigned PUT whose signature covers the type and exact size, and download
 * through a redirect to a presigned GET that lasts five minutes.
 */
export class S3Storage implements FileStorage {
  readonly kind = "s3";
  readonly maxBytes: number;
  readonly origins: string[];
  private client: S3Client;

  constructor(private opts: S3Options) {
    this.maxBytes = opts.maxBytes ?? 20 * 1024 * 1024;
    this.client = new S3Client({
      region: opts.region,
      endpoint: opts.endpoint,
      forcePathStyle: true, // one origin for every bucket, which keeps the CSP simple
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
    });
    this.origins = [opts.endpoint ? new URL(opts.endpoint).origin : `https://s3.${opts.region}.amazonaws.com`];
  }

  private key(a: Attachment) {
    return `chats/${a.chatId}/${a.id}`;
  }

  async uploadTarget(a: Attachment) {
    const command = new PutObjectCommand({
      Bucket: this.opts.bucket,
      Key: this.key(a),
      ContentType: a.contentType,
      ContentLength: a.size,
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: 600,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
    return { url, headers: { "content-type": a.contentType } };
  }

  async hasFile(a: Attachment) {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.opts.bucket, Key: this.key(a) }));
      return head.ContentLength === a.size;
    } catch {
      return false;
    }
  }

  async download(a: Attachment) {
    const inline = a.contentType.startsWith("image/");
    const command = new GetObjectCommand({
      Bucket: this.opts.bucket,
      Key: this.key(a),
      ResponseContentType: a.contentType,
      ResponseContentDisposition: contentDisposition(a, inline),
    });
    return { redirect: await getSignedUrl(this.client, command, { expiresIn: 300 }) };
  }

  async remove(a: Attachment) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: this.key(a) }));
  }
}

/** `inline` for images we show, `attachment` (download) for everything else, with a safe file name. */
export function contentDisposition(a: Pick<Attachment, "name">, inline: boolean) {
  const ascii = a.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`;
}
