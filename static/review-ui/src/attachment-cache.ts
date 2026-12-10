export const CHUNK_BYTES = 320 * 1024;
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const CACHE_BYTES = 64 * 1024 * 1024;
const PREFETCH_CHUNKS = 8;

export interface VideoAttachment { id: string; name: string; mimeType: string; size: number; playable: boolean }
export type AttachmentSource = Omit<VideoAttachment, 'name'>;
export type AttachmentProgress = { received: number; total: number };
export type ReportProgress = (progress: AttachmentProgress) => void;
export type ReadChunk = (issueKey: string, file: AttachmentSource, offset: number) => Promise<Uint8Array<ArrayBuffer>>;

export class AttachmentCache {
  private readonly cached = new Map<string, Uint8Array<ArrayBuffer>>();
  private readonly pending = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
  private bytes = 0;

  constructor(private readonly read: ReadChunk, private readonly capacity = CACHE_BYTES) {}

  private chunk(issueKey: string, file: AttachmentSource, offset: number) {
    const key = JSON.stringify([issueKey, file.id, file.size, offset]);
    const cached = this.cached.get(key);
    if (cached) {
      this.cached.delete(key);
      this.cached.set(key, cached);
      return Promise.resolve(cached);
    }
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    const request = this.read(issueKey, file, offset).then((bytes) => {
      if (bytes.length !== Math.min(CHUNK_BYTES, file.size - offset)) throw new Error('Incomplete Jira video.');
      if (bytes.length <= this.capacity) {
        this.cached.set(key, bytes);
        this.bytes += bytes.length;
        while (this.bytes > this.capacity) {
          const oldest = this.cached.keys().next().value!;
          this.bytes -= this.cached.get(oldest)!.length;
          this.cached.delete(oldest);
        }
      }
      return bytes;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  private async load(issueKey: string, file: AttachmentSource, signal: AbortSignal, limit: number, concurrency: number,
    report?: ReportProgress) {
    if (!file.playable || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
      throw new Error('Choose a Jira video attachment of 50 MiB or less, or open a local copy.');
    }
    signal.throwIfAborted();
    const count = Math.min(limit, Math.ceil(file.size / CHUNK_BYTES));
    const chunks: Uint8Array<ArrayBuffer>[] = new Array(count);
    let next = 0;
    let received = 0;
    let failed = false;
    report?.({ received, total: file.size });
    async function worker(read: (offset: number) => Promise<Uint8Array<ArrayBuffer>>) {
      try {
        while (!failed && next < count) {
          signal.throwIfAborted();
          const index = next++;
          chunks[index] = await read(index * CHUNK_BYTES);
          if (!signal.aborted && !failed && report) {
            received += chunks[index]!.byteLength;
            report({ received, total: file.size });
          }
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, count) },
      () => worker((offset) => this.chunk(issueKey, file, offset))));
    signal.throwIfAborted();
    return chunks;
  }

  async prefetch(issueKey: string, file: AttachmentSource, signal: AbortSignal) {
    await this.load(issueKey, file, signal, PREFETCH_CHUNKS, 2);
  }

  async blob(issueKey: string, file: AttachmentSource, signal: AbortSignal, report?: ReportProgress) {
    const parts = await this.load(issueKey, file, signal, Infinity, 4, report);
    return new Blob(parts, { type: /^video\//i.test(file.mimeType) ? file.mimeType : '' });
  }
}
