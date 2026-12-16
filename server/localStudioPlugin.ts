import fs from 'node:fs/promises';
import { existsSync, createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer, PreviewServer } from 'vite';

interface Json3Seg {
  utf8?: string;
  tOffsetMs?: number;
}

interface Json3Event {
  tStartMs?: number;
  dDurationMs?: number;
  segs?: Json3Seg[];
}

interface WordTokenDto {
  index: number;
  start: number;
  end: number;
  text: string;
  clean: string;
}

interface TranscriptLineDto {
  id: string;
  startWord: number;
  endWord: number;
  startTime: number;
  endTime: number;
  text: string;
}

function safeId(raw: string): string {
  const cleaned = decodeURIComponent(raw).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid identifier');
  }
  return cleaned;
}

function resolveFfmpegBin(): string {
  const winCandidate = 'C:\\tools\\ffmpeg\\bin\\ffmpeg.exe';
  if (existsSync(winCandidate)) return winCandidate;
  return 'ffmpeg';
}

function resolveYtDlpBin(): string {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe'),
    path.join(localApp, 'Programs', 'yt-dlp', 'yt-dlp.exe'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return 'yt-dlp';
}

export function isValidYoutubeUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be'
    );
  } catch {
    return false;
  }
}

export function extractYoutubeVideoId(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const seg = u.pathname.split('/').filter(Boolean)[0];
      return seg && /^[a-zA-Z0-9_-]{6,20}$/.test(seg) ? seg : null;
    }
    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['live', 'shorts', 'embed', 'v'].includes(parts[0])) {
        const id = parts[1];
        return /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function ytJsRuntimeArgs(): string[] {
  return ['--js-runtimes', `node:${process.execPath}`];
}

export function secToYtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

async function readBodyBuffer(req: IncomingMessage, maxBytes = 150 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Payload exceeds limit');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const buf = await readBodyBuffer(req, 64 * 1024 * 1024);
  if (buf.length === 0) return {} as T;
  return JSON.parse(buf.toString('utf8')) as T;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(body);
}

function execCommand(
  cmd: string,
  args: string[],
  cwd?: string,
  timeoutMs = 180_000,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      // In the desktop app, yt-dlp's `--js-runtimes node:<execPath>` points at the app exe: make it act as Node
      env: process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s: ${cmd}`));
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${path.basename(cmd)} exited (${code}): ${stderr.slice(-800) || stdout.slice(-400)}`));
      }
    });
  });
}

function cleanWord(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9']/g, '');
}

export function parseJson3Subtitles(rawJson: string): {
  words: WordTokenDto[];
  lines: TranscriptLineDto[];
} {
  const parsed = JSON.parse(rawJson) as { events?: Json3Event[] };
  const events = parsed.events ?? [];
  const rawTokens: Array<{ start: number; end: number; text: string }> = [];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const baseMs = ev.tStartMs ?? 0;
    const evDurMs = Math.max(400, ev.dDurationMs ?? 2500);
    const segs = ev.segs ?? [];
    if (segs.length === 0) continue;

    // Filter meaningful text segments with timestamps
    const segEntries: Array<{ startMs: number; text: string }> = [];
    for (const seg of segs) {
      const txt = (seg.utf8 ?? '').replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      if (/^\[.*\]$/.test(txt)) continue; // skip [Music] / [Applause] tags
      segEntries.push({
        startMs: baseMs + (seg.tOffsetMs ?? 0),
        text: txt,
      });
    }
    if (segEntries.length === 0) continue;

    for (let j = 0; j < segEntries.length; j++) {
      const cur = segEntries[j];
      const nextMs =
        j + 1 < segEntries.length ? segEntries[j + 1].startMs : baseMs + evDurMs;
      const pieces = cur.text.split(/\s+/).filter(Boolean);
      const spanMs = Math.max(150, nextMs - cur.startMs);
      const stepMs = spanMs / Math.max(1, pieces.length);

      for (let k = 0; k < pieces.length; k++) {
        const piece = pieces[k];
        const wStart = Number(((cur.startMs + k * stepMs) / 1000).toFixed(3));
        const wEnd = Number(((cur.startMs + (k + 1) * stepMs) / 1000).toFixed(3));
        const prev = rawTokens[rawTokens.length - 1];
        // Deduplicate rolling YouTube auto-caption echo tokens
        if (
          prev &&
          prev.text.toLowerCase() === piece.toLowerCase() &&
          Math.abs(wStart - prev.start) < 0.25
        ) {
          continue;
        }
        rawTokens.push({ start: wStart, end: Math.max(wStart + 0.08, wEnd), text: piece });
      }
    }
  }

  rawTokens.sort((a, b) => a.start - b.start);
  const words: WordTokenDto[] = rawTokens.map((t, idx) => {
    const nextStart = rawTokens[idx + 1]?.start;
    const end = nextStart && t.end > nextStart ? Math.max(t.start + 0.05, nextStart) : t.end;
    return {
      index: idx,
      start: t.start,
      end: Number(end.toFixed(3)),
      text: t.text,
      clean: cleanWord(t.text),
    };
  });

  // Group into readable 10-word / pause-delimited transcript lines
  const lines: TranscriptLineDto[] = [];
  let bucket: WordTokenDto[] = [];
  const flushLine = () => {
    if (bucket.length === 0) return;
    lines.push({
      id: `yt-line-${lines.length}`,
      startWord: bucket[0].index,
      endWord: bucket[bucket.length - 1].index,
      startTime: bucket[0].start,
      endTime: bucket[bucket.length - 1].end,
      text: bucket.map((w) => w.text).join(' '),
    });
    bucket = [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    bucket.push(w);
    const next = words[i + 1];
    const pause = next ? next.start - w.end : 1;
    if (bucket.length >= 12 || /[.!?]$/.test(w.text) || pause > 0.9) {
      flushLine();
    }
  }
  flushLine();

  return { words, lines };
}

function parseVttTimestamp(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(clean) || 0;
}

export function parseVttSubtitles(rawVtt: string): {
  words: WordTokenDto[];
  lines: TranscriptLineDto[];
} {
  const blocks = rawVtt.replace(/\r/g, '').split(/\n\n+/);
  const words: WordTokenDto[] = [];
  const lines: TranscriptLineDto[] = [];
  let lastLineText = '';

  for (const blk of blocks) {
    const rowLines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = rowLines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const [sRaw, eRaw] = rowLines[timeIdx].split('-->').map((s) => s.trim().split(' ')[0]);
    const startSec = parseVttTimestamp(sRaw);
    const endSec = Math.max(startSec + 0.4, parseVttTimestamp(eRaw));
    const text = rowLines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\[.*?\]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text === lastLineText) continue;
    lastLineText = text;

    const pieces = text.split(/\s+/).filter(Boolean);
    const step = (endSec - startSec) / Math.max(1, pieces.length);
    const lineStartWord = words.length;
    for (let k = 0; k < pieces.length; k++) {
      const ws = Number((startSec + k * step).toFixed(3));
      const we = Number((startSec + (k + 1) * step).toFixed(3));
      words.push({
        index: words.length,
        start: ws,
        end: we,
        text: pieces[k],
        clean: cleanWord(pieces[k]),
      });
    }
    if (words.length > lineStartWord) {
      lines.push({
        id: `yt-line-${lines.length}`,
        startWord: lineStartWord,
        endWord: words.length - 1,
        startTime: words[lineStartWord].start,
        endTime: words[words.length - 1].end,
        text,
      });
    }
  }

  return { words, lines };
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function parseXmlSubtitles(rawXml: string): {
  words: WordTokenDto[];
  lines: TranscriptLineDto[];
} {
  // Handle both srv3 (<p t="ms" d="ms">...</p>) and standard (<text start="s" dur="s">...</text>)
  const events: Json3Event[] = [];
  const pRegex = /<p\s+([^>]*)>([\s\S]*?)<\/p>/g;
  let match: RegExpExecArray | null;
  while ((match = pRegex.exec(rawXml)) !== null) {
    const attrs = match[1];
    const body = match[2];
    const tMatch = /\bt="(\d+)"/.exec(attrs);
    if (!tMatch) continue;
    const dMatch = /\bd="(\d+)"/.exec(attrs);
    const tStartMs = Number(tMatch[1]);
    const dDurationMs = dMatch ? Number(dMatch[1]) : 2500;

    const segs: Json3Seg[] = [];
    const sRegex = /<s(?:\s+[^>]*)?>([\s\S]*?)<\/s>/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = sRegex.exec(body)) !== null) {
      const fullTag = sMatch[0];
      const offMatch = /\bt="(\d+)"/.exec(fullTag);
      const text = decodeXmlEntities(sMatch[1].replace(/<[^>]+>/g, ''));
      if (text.trim()) {
        segs.push({ utf8: text, tOffsetMs: offMatch ? Number(offMatch[1]) : 0 });
      }
    }
    if (segs.length === 0) {
      const plain = decodeXmlEntities(body.replace(/<[^>]+>/g, '')).trim();
      if (plain) segs.push({ utf8: plain, tOffsetMs: 0 });
    }
    if (segs.length > 0) {
      events.push({ tStartMs, dDurationMs, segs });
    }
  }

  if (events.length === 0) {
    const textRegex = /<text\s+([^>]*)>([\s\S]*?)<\/text>/g;
    while ((match = textRegex.exec(rawXml)) !== null) {
      const attrs = match[1];
      const startM = /\bstart="([\d.]+)"/.exec(attrs);
      if (!startM) continue;
      const durM = /\bdur="([\d.]+)"/.exec(attrs);
      const plain = decodeXmlEntities(match[2].replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      if (!plain) continue;
      events.push({
        tStartMs: Math.round(Number(startM[1]) * 1000),
        dDurationMs: Math.round((durM ? Number(durM[1]) : 2.5) * 1000),
        segs: [{ utf8: plain, tOffsetMs: 0 }],
      });
    }
  }

  return parseJson3Subtitles(JSON.stringify({ events }));
}

interface InnertubeCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

interface InnertubePlayerResponse {
  videoDetails?: {
    videoId?: string;
    title?: string;
    author?: string;
    lengthSeconds?: string;
    thumbnail?: { thumbnails?: Array<{ url?: string }> };
  };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: InnertubeCaptionTrack[];
    };
  };
}

function pickPreferredTrack(tracks: InnertubeCaptionTrack[]): InnertubeCaptionTrack | null {
  const usable = tracks.filter((t) => Boolean(t.baseUrl));
  if (usable.length === 0) return null;
  const isEn = (code?: string) => Boolean(code && (code === 'en' || code.startsWith('en-')));
  return (
    usable.find((t) => isEn(t.languageCode) && t.kind !== 'asr') ??
    usable.find((t) => t.languageCode === 'en') ??
    usable.find((t) => isEn(t.languageCode)) ??
    usable[0]
  );
}

async function fetchYoutubeTranscriptDirect(videoId: string): Promise<{
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnailUrl: string;
  words: WordTokenDto[];
  lines: TranscriptLineDto[];
} | null> {
  const clients = [
    {
      ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
      client: { clientName: 'ANDROID', clientVersion: '20.10.38', hl: 'en', gl: 'US' },
    },
    {
      ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)',
      client: { clientName: 'IOS', clientVersion: '20.10.4', hl: 'en', gl: 'US' },
    },
  ];

  let playerData: InnertubePlayerResponse | null = null;
  let tracks: InnertubeCaptionTrack[] = [];

  for (const cfg of clients) {
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': cfg.ua,
        },
        body: JSON.stringify({
          context: { client: cfg.client },
          videoId,
        }),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as InnertubePlayerResponse;
      const candidateTracks =
        json.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      if (candidateTracks.length > 0) {
        playerData = json;
        tracks = candidateTracks;
        break;
      }
      if (!playerData && json.videoDetails) {
        playerData = json;
      }
    } catch {
      // Try next Innertube client
    }
  }

  // Fallback to watch HTML player response if Innertube clients returned no tracks
  if (tracks.length === 0) {
    try {
      const htmlRes = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (htmlRes.ok) {
        const html = await htmlRes.text();
        const marker = 'ytInitialPlayerResponse = ';
        const idx = html.indexOf(marker);
        if (idx !== -1) {
          const slice = html.slice(idx + marker.length);
          const endIdx = slice.indexOf(';</script>');
          const jsonStr = endIdx !== -1 ? slice.slice(0, endIdx) : slice;
          const parsedPlayer = JSON.parse(jsonStr) as InnertubePlayerResponse;
          const htmlTracks =
            parsedPlayer.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
          if (htmlTracks.length > 0) {
            playerData = parsedPlayer;
            tracks = htmlTracks;
          }
        }
      }
    } catch {
      // Fall back to yt-dlp
    }
  }

  const chosen = pickPreferredTrack(tracks);
  if (!chosen?.baseUrl) return null;

  let parsed: { words: WordTokenDto[]; lines: TranscriptLineDto[] } | null = null;
  try {
    const jsonUrl = new URL(chosen.baseUrl);
    jsonUrl.searchParams.set('fmt', 'json3');
    const jsonRes = await fetch(jsonUrl.toString());
    if (jsonRes.ok) {
      const body = await jsonRes.text();
      if (body.trimStart().startsWith('{')) {
        parsed = parseJson3Subtitles(body);
      } else if (body.trimStart().startsWith('<')) {
        parsed = parseXmlSubtitles(body);
      }
    }
  } catch {
    // Try raw URL below
  }

  if (!parsed || parsed.words.length === 0) {
    try {
      const rawRes = await fetch(chosen.baseUrl);
      if (rawRes.ok) {
        const body = await rawRes.text();
        if (body.trimStart().startsWith('{')) {
          parsed = parseJson3Subtitles(body);
        } else if (body.trimStart().startsWith('<')) {
          parsed = parseXmlSubtitles(body);
        }
      }
    } catch {
      return null;
    }
  }

  if (!parsed || parsed.words.length === 0) return null;
  const thumbs = playerData?.videoDetails?.thumbnail?.thumbnails ?? [];
  return {
    videoId: playerData?.videoDetails?.videoId || videoId,
    title: playerData?.videoDetails?.title || 'YouTube Sermon',
    channel: playerData?.videoDetails?.author || 'YouTube',
    durationSec: Number(
      playerData?.videoDetails?.lengthSeconds || parsed.words.at(-1)?.end || 0,
    ),
    thumbnailUrl: thumbs[thumbs.length - 1]?.url || '',
    words: parsed.words,
    lines: parsed.lines,
  };
}

/** Moves a finished temp file into the media store as `<id>.bin` and writes its metadata. */
async function commitMediaFile(mediaDir: string, id: string, tmpPath: string, name: string, mimeType: string) {
  const binPath = path.join(mediaDir, `${id}.bin`);
  await fs.rm(binPath, { force: true });
  await fs.rm(path.join(mediaDir, `${id}.link.json`), { force: true });
  await fs.rename(tmpPath, binPath);
  await fs.writeFile(
    path.join(mediaDir, `${id}.meta.json`),
    JSON.stringify({ id, name, mimeType, createdAt: Date.now() }),
  );
  return (await fs.stat(binPath)).size;
}

interface MediaLink {
  path: string;
  name?: string;
  mimeType?: string;
  size?: number;
}

async function readMediaLink(mediaDir: string, id: string): Promise<MediaLink | null> {
  try {
    const link = JSON.parse(await fs.readFile(path.join(mediaDir, `${id}.link.json`), 'utf8')) as MediaLink;
    return typeof link.path === 'string' && link.path ? link : null;
  } catch {
    return null;
  }
}

/**
 * Where a stored media item's bytes are: its own copy (`<id>.bin`) or, for big files the desktop
 * app links instead of copying, the original file on disk. Null when neither exists.
 */
async function resolveStoredMediaPath(mediaDir: string, id: string): Promise<string | null> {
  const binPath = path.join(mediaDir, `${id}.bin`);
  if (existsSync(binPath)) return binPath;
  const link = await readMediaLink(mediaDir, id);
  if (link && existsSync(link.path)) return link.path;
  return null;
}

/** Free bytes on the drive holding `dir` (Infinity if it can't be read). */
async function freeBytes(dir: string): Promise<number> {
  try {
    const s = await fs.statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const DISK_HEADROOM_BYTES = 500 * 1024 * 1024;
/** The desktop app links files bigger than this to their original location instead of copying */
const LINK_THRESHOLD_BYTES = 256 * 1024 * 1024;

function gb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * Desktop app: stores a file the user picked by its place on disk, so a multi-GB video never has
 * to pass through the page's memory. Big files are linked (nothing copied, like Premiere/Resolve);
 * if the original is later moved or deleted the item shows as missing and can be relinked.
 * Small files are copied so they survive the original being cleaned up.
 */
export async function importMediaFromPath(
  dataRoot: string,
  rawId: string,
  sourcePath: string,
  name: string,
  mimeType: string,
): Promise<{ size: number; linked: boolean }> {
  const id = safeId(rawId);
  const mediaDir = path.join(dataRoot, 'media');
  await fs.mkdir(mediaDir, { recursive: true });
  const src = await fs.stat(sourcePath);
  if (!src.isFile() || src.size === 0) throw new Error('Not a readable file');
  const mime = mimeType || 'application/octet-stream';

  if (src.size > LINK_THRESHOLD_BYTES || src.size + DISK_HEADROOM_BYTES > (await freeBytes(mediaDir))) {
    await fs.rm(path.join(mediaDir, `${id}.bin`), { force: true });
    const link: MediaLink = { path: path.resolve(sourcePath), name, mimeType: mime, size: src.size };
    await fs.writeFile(path.join(mediaDir, `${id}.link.json`), JSON.stringify(link));
    await fs.writeFile(
      path.join(mediaDir, `${id}.meta.json`),
      JSON.stringify({ id, name, mimeType: mime, createdAt: Date.now(), linkedPath: link.path }),
    );
    return { size: src.size, linked: true };
  }

  const tmpPath = path.join(mediaDir, `${id}.bin.${process.pid}-${Date.now()}.part`);
  try {
    await fs.copyFile(sourcePath, tmpPath);
    return { size: await commitMediaFile(mediaDir, id, tmpPath, name, mime), linked: false };
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

/**
 * Desktop app: pulls the audio track out of a stored video with ffmpeg (48 kHz stereo WAV) and
 * stores it as another media item. Much lighter than decoding the whole video in the page.
 */
export async function extractAudioToMedia(
  dataRoot: string,
  rawSrcId: string,
  rawDstId: string,
  name: string,
): Promise<{ size: number }> {
  const srcId = safeId(rawSrcId);
  const dstId = safeId(rawDstId);
  const mediaDir = path.join(dataRoot, 'media');
  const srcPath = await resolveStoredMediaPath(mediaDir, srcId);
  if (!srcPath) throw new Error('Source media is not in the store');
  // The WAV is ~11.5 MB per minute; refuse up front when the drive is nearly full
  const free = await freeBytes(mediaDir);
  if (free < DISK_HEADROOM_BYTES) {
    throw new Error(`Not enough disk space to extract the audio (${gb(free)} free on the data drive)`);
  }
  const tmpPath = path.join(mediaDir, `${dstId}.${process.pid}-${Date.now()}.part.wav`);
  try {
    await execCommand(
      resolveFfmpegBin(),
      ['-hide_banner', '-nostats', '-loglevel', 'error', '-y', '-i', srcPath, '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', tmpPath],
      undefined,
      30 * 60_000,
    );
    return { size: await commitMediaFile(mediaDir, dstId, tmpPath, name, 'audio/wav') };
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

/**
 * Local API for projects, media, waveforms, settings and YouTube import. Data lives in
 * `<workspaceRoot>/.sermoncutter-data` unless `opts.dataRoot` is given (the desktop app passes its own).
 */
export function createStudioMiddleware(workspaceRoot: string, opts?: { dataRoot?: string }) {
  const dataRoot = opts?.dataRoot ?? path.join(workspaceRoot, '.sermoncutter-data');
  const projectsDir = path.join(dataRoot, 'projects');
  const mediaDir = path.join(dataRoot, 'media');
  const waveformsDir = path.join(dataRoot, 'waveforms');
  const settingsDir = path.join(dataRoot, 'settings');
  const reelsDir = path.join(dataRoot, 'reels');

  const ensureDirs = async () => {
    await Promise.all([
      fs.mkdir(projectsDir, { recursive: true }),
      fs.mkdir(mediaDir, { recursive: true }),
      fs.mkdir(waveformsDir, { recursive: true }),
      fs.mkdir(settingsDir, { recursive: true }),
      fs.mkdir(reelsDir, { recursive: true }),
    ]);
  };

  return async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> => {
    const rawUrl = req.url ?? '';
    const pathname = rawUrl.split('?')[0];

    if (!pathname.startsWith('/api/local-store') && !pathname.startsWith('/api/youtube')) {
      next();
      return;
    }

    try {
      await ensureDirs();

      // 1. Disk-backed Project & Media Persistence (/api/local-store/...)
      if (pathname === '/api/local-store/projects') {
        if (req.method === 'GET') {
          const files = await fs.readdir(projectsDir);
          const list: Array<{ updatedAt?: number }> = [];
          for (const f of files) {
            if (!f.endsWith('.json')) continue;
            try {
              const txt = await fs.readFile(path.join(projectsDir, f), 'utf8');
              list.push(JSON.parse(txt) as { updatedAt?: number });
            } catch {
              // Skip unreadable file
            }
          }
          list.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
          sendJson(res, 200, list);
          return;
        }
      }

      if (pathname.startsWith('/api/local-store/projects/')) {
        const id = safeId(pathname.slice('/api/local-store/projects/'.length));
        const filePath = path.join(projectsDir, `${id}.json`);
        if (req.method === 'GET') {
          if (!existsSync(filePath)) {
            sendJson(res, 404, { error: 'Not found' });
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(await fs.readFile(filePath, 'utf8'));
          return;
        }
        if (req.method === 'PUT') {
          const body = await readBodyBuffer(req, 64 * 1024 * 1024);
          await fs.writeFile(filePath, body);
          sendJson(res, 200, { ok: true });
          return;
        }
        if (req.method === 'DELETE') {
          await fs.rm(filePath, { force: true });
          await fs.rm(path.join(waveformsDir, `${id}.json`), { force: true });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      if (pathname.startsWith('/api/local-store/waveforms/')) {
        const id = safeId(pathname.slice('/api/local-store/waveforms/'.length));
        const filePath = path.join(waveformsDir, `${id}.json`);
        if (req.method === 'GET') {
          if (!existsSync(filePath)) {
            sendJson(res, 404, { error: 'Not found' });
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(await fs.readFile(filePath, 'utf8'));
          return;
        }
        if (req.method === 'PUT') {
          const body = await readBodyBuffer(req, 32 * 1024 * 1024);
          await fs.writeFile(filePath, body);
          sendJson(res, 200, { ok: true });
          return;
        }
        if (req.method === 'DELETE') {
          await fs.rm(filePath, { force: true });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      if (pathname.startsWith('/api/local-store/media/')) {
        const id = safeId(pathname.slice('/api/local-store/media/'.length));
        const binPath = path.join(mediaDir, `${id}.bin`);
        const metaPath = path.join(mediaDir, `${id}.meta.json`);
        const linkPath = path.join(mediaDir, `${id}.link.json`);
        if (req.method === 'HEAD') {
          res.statusCode = (await resolveStoredMediaPath(mediaDir, id)) ? 200 : 404;
          res.end();
          return;
        }
        if (req.method === 'GET') {
          const filePath = await resolveStoredMediaPath(mediaDir, id);
          if (!filePath) {
            sendJson(res, 404, { error: 'Not found' });
            return;
          }
          const stat = await fs.stat(filePath);
          let meta: { name?: string; mimeType?: string } = {};
          if (existsSync(metaPath)) {
            try {
              meta = JSON.parse(await fs.readFile(metaPath, 'utf8')) as {
                name?: string;
                mimeType?: string;
              };
            } catch {
              meta = {};
            }
          }
          res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cache-Control', 'no-store');
          if (meta.name) {
            try {
              res.setHeader('X-Media-Name', encodeURIComponent(meta.name));
            } catch {
              // Ignore unencodable characters
            }
          }
          const rangeHeader = req.headers.range;
          if (rangeHeader && stat.size > 0) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
            if (match) {
              const start = match[1] ? Number(match[1]) : 0;
              const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
              if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < stat.size) {
                res.statusCode = 206;
                res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
                res.setHeader('Content-Length', String(end - start + 1));
                const stream = createReadStream(filePath, { start, end });
                stream.on('error', () => {
                  if (!res.headersSent) res.statusCode = 500;
                  res.end();
                });
                stream.pipe(res);
                return;
              }
            }
          }
          res.statusCode = 200;
          res.setHeader('Content-Length', String(stat.size));
          const stream = createReadStream(filePath);
          stream.on('error', () => {
            if (!res.headersSent) res.statusCode = 500;
            res.end();
          });
          stream.pipe(res);
          return;
        }
        if (req.method === 'PUT') {
          const name = decodeURIComponent(
            String(req.headers['x-media-name'] || `${id}.bin`),
          );
          const mimeType = String(
            req.headers['x-media-mime'] || req.headers['content-type'] || 'application/octet-stream',
          );
          // Stream straight to disk: sermon videos are often several GB, far too big to buffer in
          // memory. Write to a temp file and rename so a cancelled upload never leaves a partial .bin.
          const incoming = Number(req.headers['content-length'] || 0);
          const free = await freeBytes(mediaDir);
          if (incoming > 0 && incoming + DISK_HEADROOM_BYTES / 5 > free) {
            req.resume();
            sendJson(res, 507, { error: `Not enough disk space (${gb(incoming)} needed, ${gb(free)} free)` });
            return;
          }
          const tmpPath = `${binPath}.${process.pid}-${Date.now()}.part`;
          try {
            await pipeline(req, createWriteStream(tmpPath));
            const written = (await fs.stat(tmpPath)).size;
            const expected = Number(req.headers['content-length'] || 0);
            if (written === 0 || (expected > 0 && written !== expected)) {
              throw new Error(`Incomplete upload (${written} of ${expected || '?'} bytes)`);
            }
            await fs.rm(binPath, { force: true });
            await fs.rename(tmpPath, binPath);
            await fs.rm(linkPath, { force: true });
          } catch (err) {
            await fs.rm(tmpPath, { force: true }).catch(() => undefined);
            throw err;
          }
          await fs.writeFile(
            metaPath,
            JSON.stringify({ id, name, mimeType, createdAt: Date.now() }),
          );
          sendJson(res, 200, { ok: true });
          return;
        }
        if (req.method === 'DELETE') {
          // A linked original belongs to the user: only forget the link, never delete their file
          await fs.rm(binPath, { force: true });
          await fs.rm(linkPath, { force: true });
          await fs.rm(metaPath, { force: true });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      if (pathname.startsWith('/api/local-store/settings/')) {
        const key = safeId(pathname.slice('/api/local-store/settings/'.length));
        const filePath = path.join(settingsDir, `${key}.json`);
        if (req.method === 'GET') {
          if (!existsSync(filePath)) {
            sendJson(res, 404, { error: 'Not found' });
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(await fs.readFile(filePath, 'utf8'));
          return;
        }
        if (req.method === 'PUT') {
          // Installed Bible versions are stored one per key and run 4–7 MB each.
          const body = await readBodyBuffer(req, 24 * 1024 * 1024);
          await fs.writeFile(filePath, body);
          sendJson(res, 200, { ok: true });
          return;
        }
        if (req.method === 'DELETE') {
          await fs.rm(filePath, { force: true });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // 2. YouTube Transcript Extraction (NO video download!)
      if (pathname === '/api/youtube/transcript' && req.method === 'POST') {
        const { url } = await readJsonBody<{ url?: string }>(req);
        if (!url || !isValidYoutubeUrl(url)) {
          sendJson(res, 400, { error: 'Please enter a valid YouTube video URL.' });
          return;
        }

        // Fast primary path (<1.5s): direct Innertube / YouTube captions API
        const videoId = extractYoutubeVideoId(url);
        if (videoId) {
          const direct = await fetchYoutubeTranscriptDirect(videoId);
          if (direct && direct.words.length > 0) {
            sendJson(res, 200, direct);
            return;
          }
        }

        // Fallback path: yt-dlp with explicit Node JS runtime & broad sub selectors
        const ytDlp = resolveYtDlpBin();
        const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sc-yt-sub-'));
        try {
          const { stdout } = await execCommand(
            ytDlp,
            [
              '--no-playlist',
              ...ytJsRuntimeArgs(),
              '--ignore-errors',
              '--skip-download',
              '--dump-single-json',
              '--write-subs',
              '--write-auto-subs',
              '--sub-langs',
              'en.*,en,en-orig',
              '--sub-format',
              'json3/vtt/srt',
              '-o',
              path.join(workDir, '%(id)s.%(ext)s'),
              url.trim(),
            ],
            workDir,
            90_000,
          );

          const jsonStart = stdout.indexOf('{');
          if (jsonStart === -1) {
            throw new Error('YouTube metadata response was empty.');
          }
          const meta = JSON.parse(stdout.slice(jsonStart)) as {
            id?: string;
            title?: string;
            channel?: string;
            uploader?: string;
            duration?: number;
            thumbnail?: string;
            subtitles?: Record<string, Array<{ ext?: string; url?: string }>>;
            automatic_captions?: Record<string, Array<{ ext?: string; url?: string }>>;
          };

          const files = await fs.readdir(workDir);
          const json3File = files.find((f) => f.endsWith('.json3'));
          const vttFile = files.find((f) => f.endsWith('.vtt') || f.endsWith('.srt'));

          let parsed: { words: WordTokenDto[]; lines: TranscriptLineDto[] } | null = null;
          if (json3File) {
            parsed = parseJson3Subtitles(
              await fs.readFile(path.join(workDir, json3File), 'utf8'),
            );
          } else if (vttFile) {
            parsed = parseVttSubtitles(
              await fs.readFile(path.join(workDir, vttFile), 'utf8'),
            );
          } else {
            // Pull caption URL directly from yt-dlp JSON if file write skipped
            const trackMap = { ...(meta.automatic_captions || {}), ...(meta.subtitles || {}) };
            const enKey =
              Object.keys(trackMap).find((k) => k === 'en' || k === 'en-orig') ??
              Object.keys(trackMap).find((k) => k.startsWith('en'));
            const candidate = enKey
              ? trackMap[enKey]?.find((f) => f.ext === 'json3') ?? trackMap[enKey]?.[0]
              : undefined;
            if (candidate?.url) {
              const subRes = await fetch(candidate.url);
              if (subRes.ok) {
                const subTxt = await subRes.text();
                if (subTxt.trimStart().startsWith('{')) parsed = parseJson3Subtitles(subTxt);
                else if (subTxt.includes('<timedtext') || subTxt.includes('<text'))
                  parsed = parseXmlSubtitles(subTxt);
                else parsed = parseVttSubtitles(subTxt);
              }
            }
          }

          if (!parsed || parsed.words.length === 0) {
            sendJson(res, 422, {
              error:
                'No captions or auto-generated transcript were available for this YouTube video.',
            });
            return;
          }

          sendJson(res, 200, {
            videoId: meta.id || videoId || 'youtube',
            title: meta.title || 'YouTube Sermon',
            channel: meta.channel || meta.uploader || 'YouTube',
            durationSec: Number(meta.duration ?? parsed.words.at(-1)?.end ?? 0),
            thumbnailUrl: meta.thumbnail || '',
            words: parsed.words,
            lines: parsed.lines,
          });
          return;
        } finally {
          await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      // 3. YouTube Selective Section Streaming & Concatenation (Only Streams Selected Clips!)
      if (pathname === '/api/youtube/assemble-reel' && req.method === 'POST') {
        const body = await readJsonBody<{
          url?: string;
          aspectRatio?: '9:16' | '16:9' | '1:1';
          title?: string;
          segments?: Array<{ start: number; end: number }>;
        }>(req);

        if (!body.url || !isValidYoutubeUrl(body.url)) {
          sendJson(res, 400, { error: 'Please provide a valid YouTube URL.' });
          return;
        }
        const segments = (body.segments ?? []).filter(
          (s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start + 0.2,
        );
        if (segments.length === 0 || segments.length > 15) {
          sendJson(res, 400, { error: 'Provide between 1 and 15 valid segments.' });
          return;
        }

        const totalClipSec = segments.reduce((acc, s) => acc + (s.end - s.start), 0);
        if (totalClipSec > 240) {
          sendJson(res, 400, {
            error: 'Total streamed Reel duration cannot exceed 4 minutes per assembly.',
          });
          return;
        }

        const ytDlp = resolveYtDlpBin();
        const ffmpeg = resolveFfmpegBin();
        const ffmpegDir = path.dirname(ffmpeg);
        const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sc-yt-reel-'));

        try {
          const slug = (body.title || 'youtube-reel')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 48);
          const outFileName = `${slug || 'youtube-reel'}-${Date.now()}.mp4`;
          const outFilePath = path.join(reelsDir, outFileName);

          const aspect = body.aspectRatio || '9:16';
          const targetFilter =
            aspect === '9:16'
              ? 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,format=yuv420p'
              : aspect === '1:1'
                ? 'scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1,fps=30,format=yuv420p'
                : 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p';

          // Step 1: Resolve direct stream URLs once (avoids hanging SABR downloads per clip)
          let streamUrls: string[] = [];
          try {
            const { stdout: urlStdout } = await execCommand(
              ytDlp,
              [
                '--no-playlist',
                ...ytJsRuntimeArgs(),
                '--extractor-args',
                'youtube:player_client=web_safari,android',
                '-f',
                'b[ext=mp4]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/b',
                '-g',
                body.url.trim(),
              ],
              workDir,
              45_000,
            );
            streamUrls = urlStdout
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => /^https?:\/\//.test(l));
          } catch {
            streamUrls = [];
          }

          const segmentFiles: string[] = [];
          for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const segDur = Math.max(0.25, seg.end - seg.start);
            const segOut = path.join(workDir, `seg_${i}.mp4`);

            if (streamUrls.length >= 2) {
              // Fast HTTP byte-range input seek (-ss before -i) on separated HD video + audio CDN URLs
              await execCommand(
                ffmpeg,
                [
                  '-y',
                  '-reconnect',
                  '1',
                  '-reconnect_streamed',
                  '1',
                  '-reconnect_delay_max',
                  '5',
                  '-ss',
                  seg.start.toFixed(3),
                  '-t',
                  segDur.toFixed(3),
                  '-i',
                  streamUrls[0],
                  '-reconnect',
                  '1',
                  '-reconnect_streamed',
                  '1',
                  '-reconnect_delay_max',
                  '5',
                  '-ss',
                  seg.start.toFixed(3),
                  '-t',
                  segDur.toFixed(3),
                  '-i',
                  streamUrls[1],
                  '-vf',
                  targetFilter,
                  '-af',
                  'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'veryfast',
                  '-crf',
                  '20',
                  '-c:a',
                  'aac',
                  '-b:a',
                  '192k',
                  '-shortest',
                  segOut,
                ],
                workDir,
                180_000,
              );
            } else if (streamUrls.length === 1) {
              // Single progressive MP4 URL: single HTTPS byte-range seek
              await execCommand(
                ffmpeg,
                [
                  '-y',
                  '-reconnect',
                  '1',
                  '-reconnect_streamed',
                  '1',
                  '-reconnect_delay_max',
                  '5',
                  '-ss',
                  seg.start.toFixed(3),
                  '-t',
                  segDur.toFixed(3),
                  '-i',
                  streamUrls[0],
                  '-vf',
                  targetFilter,
                  '-af',
                  'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'veryfast',
                  '-crf',
                  '20',
                  '-c:a',
                  'aac',
                  '-b:a',
                  '192k',
                  segOut,
                ],
                workDir,
                180_000,
              );
            } else {
              // Bounded yt-dlp fallback only if direct URL extraction failed
              const sectionSpec = `*${secToYtTimestamp(seg.start)}-${secToYtTimestamp(seg.end)}`;
              const rawSeg = path.join(workDir, `raw_${i}.%(ext)s`);
              await execCommand(
                ytDlp,
                [
                  '--no-playlist',
                  ...ytJsRuntimeArgs(),
                  '--extractor-args',
                  'youtube:player_client=android,web_safari',
                  ...(existsSync(ffmpegDir) ? ['--ffmpeg-location', ffmpegDir] : []),
                  '--download-sections',
                  sectionSpec,
                  '-f',
                  'b[ext=mp4]/b',
                  '--merge-output-format',
                  'mp4',
                  '-o',
                  rawSeg,
                  body.url.trim(),
                ],
                workDir,
                120_000,
              );
              const dirFiles = await fs.readdir(workDir);
              const matched = dirFiles.find((f) => f.startsWith(`raw_${i}.`));
              if (!matched) {
                throw new Error(`Segment ${i + 1} could not be streamed from YouTube.`);
              }
              await execCommand(
                ffmpeg,
                [
                  '-y',
                  '-i',
                  path.join(workDir, matched),
                  '-vf',
                  targetFilter,
                  '-af',
                  'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'veryfast',
                  '-crf',
                  '20',
                  '-c:a',
                  'aac',
                  '-b:a',
                  '192k',
                  segOut,
                ],
                workDir,
                120_000,
              );
            }

            if (!existsSync(segOut)) {
              throw new Error(`Segment ${i + 1} trimmed output missing.`);
            }
            segmentFiles.push(segOut);
          }

          if (segmentFiles.length === 1) {
            await fs.copyFile(segmentFiles[0], outFilePath);
          } else {
            const concatListPath = path.join(workDir, 'concat.txt');
            const listContent = segmentFiles
              .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
              .join('\n');
            await fs.writeFile(concatListPath, listContent, 'utf8');

            await execCommand(
              ffmpeg,
              [
                '-y',
                '-f',
                'concat',
                '-safe',
                '0',
                '-i',
                concatListPath,
                '-c',
                'copy',
                '-movflags',
                '+faststart',
                outFilePath,
              ],
              workDir,
              60_000,
            );
          }

          const stat = await fs.stat(outFilePath);
          sendJson(res, 200, {
            fileName: outFileName,
            url: `/api/youtube/reel-file/${encodeURIComponent(outFileName)}`,
            sizeBytes: stat.size,
            totalDurationSec: Number(totalClipSec.toFixed(2)),
            segmentsStreamed: segmentFiles.length,
          });
          return;
        } finally {
          await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      if (pathname.startsWith('/api/youtube/reel-file/') && req.method === 'GET') {
        const name = safeId(pathname.slice('/api/youtube/reel-file/'.length));
        const filePath = path.join(reelsDir, name);
        if (!existsSync(filePath)) {
          sendJson(res, 404, { error: 'Reel file not found' });
          return;
        }
        const stat = await fs.stat(filePath);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', `inline; filename="${name}"`);
        createReadStream(filePath).pipe(res);
        return;
      }

      next();
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message || 'Local server error' });
    }
  };
}

export function localStudioPlugin(workspaceRoot: string): Plugin {
  const middleware = createStudioMiddleware(workspaceRoot);
  return {
    name: 'sermoncutter-local-studio',
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        void middleware(req, res, next);
      });
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use((req, res, next) => {
        void middleware(req, res, next);
      });
    },
  };
}
