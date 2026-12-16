// @vitest-environment node
import { createServer, request, type Server } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStudioMiddleware } from '../../server/localStudioPlugin';

let root = '';
let server: Server;
let port = 0;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'sc-media-'));
  const mw = createStudioMiddleware(root);
  server = createServer((req, res) => {
    void mw(req, res, () => {
      res.statusCode = 404;
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await rm(root, { recursive: true, force: true });
});

function put(id: string, body: Readable, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, method: 'PUT', path: `/api/local-store/media/${id}`, headers },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    body.pipe(req);
  });
}

function chunks(totalBytes: number, chunkBytes = 1024 * 1024): Readable {
  let sent = 0;
  return new Readable({
    read() {
      if (sent >= totalBytes) return this.push(null);
      const n = Math.min(chunkBytes, totalBytes - sent);
      sent += n;
      this.push(Buffer.alloc(n, sent % 251));
    },
  });
}

describe('local store media uploads', () => {
  it('streams an upload to disk and serves it back with its name', async () => {
    const size = 12 * 1024 * 1024;
    const status = await put('libblob-test-1', chunks(size), {
      'Content-Type': 'video/mp4',
      'Content-Length': String(size),
      'X-Media-Name': encodeURIComponent('Sunday sermon.mp4'),
      'X-Media-Mime': 'video/mp4',
    });
    expect(status).toBe(200);
    const bin = await readFile(path.join(root, '.sermoncutter-data', 'media', 'libblob-test-1.bin'));
    expect(bin.length).toBe(size);
    const meta = JSON.parse(
      await readFile(path.join(root, '.sermoncutter-data', 'media', 'libblob-test-1.meta.json'), 'utf8'),
    );
    expect(meta).toMatchObject({ name: 'Sunday sermon.mp4', mimeType: 'video/mp4' });

    const res = await fetch(`http://127.0.0.1:${port}/api/local-store/media/libblob-test-1`, {
      headers: { Range: 'bytes=0-99' },
    });
    expect(res.status).toBe(206);
    expect((await res.arrayBuffer()).byteLength).toBe(100);
  });

  it('drops an interrupted upload without leaving a partial file', async () => {
    // Send 1 MB of a promised 4 MB, then drop the connection (tab closed / refresh mid-upload)
    await new Promise<void>((resolve) => {
      const req = request({
        host: '127.0.0.1',
        port,
        method: 'PUT',
        path: '/api/local-store/media/libblob-test-2',
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(4 * 1024 * 1024) },
      });
      req.on('error', () => resolve());
      req.write(Buffer.alloc(1024 * 1024, 1), () => {
        setTimeout(() => {
          req.destroy();
          resolve();
        }, 100);
      });
    });
    // give the server a moment to clean up the temp file after the socket closes
    await new Promise((r) => setTimeout(r, 400));
    const files = await readdir(path.join(root, '.sermoncutter-data', 'media'));
    expect(files.some((f) => f.startsWith('libblob-test-2'))).toBe(false);
  });
});
