/** Private object storage for supporting documents (Cloudflare R2 in production). */
export interface StoredObject {
  body: ReadableStream | ArrayBuffer;
  contentType: string;
  size: number;
}
export interface FileStorage {
  put(key: string, body: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
}

export class R2Storage implements FileStorage {
  constructor(private readonly bucket: R2Bucket) {}
  async put(key: string, body: ArrayBuffer, contentType: string) {
    await this.bucket.put(key, body, { httpMetadata: { contentType } });
  }
  async get(key: string) {
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    return { body: obj.body as ReadableStream, contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream', size: obj.size };
  }
  async delete(key: string) {
    await this.bucket.delete(key);
  }
}

/** In-memory storage for tests. */
export class MemoryStorage implements FileStorage {
  readonly objects = new Map<string, { body: ArrayBuffer; contentType: string }>();
  async put(key: string, body: ArrayBuffer, contentType: string) {
    this.objects.set(key, { body, contentType });
  }
  async get(key: string) {
    const o = this.objects.get(key);
    return o ? { body: o.body, contentType: o.contentType, size: o.body.byteLength } : null;
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}
