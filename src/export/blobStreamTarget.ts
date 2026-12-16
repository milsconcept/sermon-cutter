import { StreamTarget } from 'mp4-muxer';

/** Parts this close to the start stay as bytes: the muxer patches its box headers there at the end. */
const KEEP_AS_BYTES_BELOW = 1 << 20;

interface Part {
  pos: number;
  len: number;
  bytes?: Uint8Array;
  blob?: Blob;
}

/**
 * Collects a muxer's output as a list of Blob parts instead of one giant ArrayBuffer, so a long
 * export never needs the whole file (often 1–2 GB) in page memory: each finished piece is handed to
 * the browser's blob storage, which can keep it on disk. Late writes into earlier data (the muxer
 * fixing up size fields) are applied when the file is assembled.
 */
export class BlobStreamCollector {
  private parts: Part[] = [];
  private end = 0;
  private patches: Array<{ pos: number; data: Uint8Array }> = [];

  readonly target = new StreamTarget({
    chunked: true,
    chunkSize: 16 * 1024 * 1024,
    onData: (data, position) => this.write(data, position),
  });

  private write(data: Uint8Array, pos: number) {
    if (pos >= this.end) {
      if (pos > this.end) {
        // Never expected, but keep offsets right if the muxer skips ahead
        const gap = new Uint8Array(pos - this.end);
        this.parts.push({ pos: this.end, len: gap.length, blob: new Blob([gap]) });
      }
      const copy = data.slice();
      this.parts.push(
        pos < KEEP_AS_BYTES_BELOW
          ? { pos, len: copy.length, bytes: copy }
          : { pos, len: copy.length, blob: new Blob([copy]) },
      );
      this.end = pos + copy.length;
      return;
    }
    // Overwrite inside data already written
    const tail = pos + data.length > this.end ? data.subarray(this.end - pos) : null;
    const head = tail ? data.subarray(0, this.end - pos) : data;
    this.patches.push({ pos, data: head.slice() });
    if (tail) this.write(tail, this.end);
  }

  /** Builds the finished file. Call after `muxer.finalize()`. */
  async toBlob(type: string): Promise<Blob> {
    for (const patch of this.patches) {
      let off = 0;
      while (off < patch.data.length) {
        const at = patch.pos + off;
        const part = this.parts.find((p) => at >= p.pos && at < p.pos + p.len);
        if (!part) break;
        if (!part.bytes) {
          part.bytes = new Uint8Array(await part.blob!.arrayBuffer());
          part.blob = undefined;
        }
        const n = Math.min(patch.data.length - off, part.pos + part.len - at);
        part.bytes.set(patch.data.subarray(off, off + n), at - part.pos);
        off += n;
      }
    }
    this.patches = [];
    return new Blob(
      this.parts.map((p) => (p.bytes ? (p.bytes as Uint8Array<ArrayBuffer>) : p.blob!)),
      { type },
    );
  }
}
