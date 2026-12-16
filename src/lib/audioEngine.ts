import type { Cut, WaveformPeaksData } from '../types/project';
import { getActiveCutIntervals } from './timeMap';

let yieldChannel: MessageChannel | null = null;
const yieldWaiters: Array<() => void> = [];

/**
 * Lets the page handle other work (input, rendering, encoder callbacks) before continuing.
 * Uses an ordinary task (MessageChannel) rather than `scheduler.yield()`: yield continuations jump
 * ahead of other tasks, so a loop waiting on an encoder's queue never let the encoder's own
 * callbacks run and spun forever (the "export freezes" bug).
 */
export function yieldToMain(): Promise<void> {
  if (typeof MessageChannel === 'undefined') {
    return new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (!yieldChannel) {
    yieldChannel = new MessageChannel();
    yieldChannel.port1.onmessage = () => yieldWaiters.shift()?.();
  }
  const ch = yieldChannel;
  return new Promise<void>((resolve) => {
    yieldWaiters.push(resolve);
    ch.port2.postMessage(0);
  });
}

/**
 * Waits until a WebCodecs encoder has at most `max` items queued, so frames/audio aren't piled up
 * in memory faster than the encoder can take them.
 */
export async function waitForEncoderQueue(
  encoder: { encodeQueueSize: number; addEventListener?: (type: 'dequeue', fn: () => void, opts?: { once?: boolean }) => void },
  max: number,
): Promise<void> {
  while (encoder.encodeQueueSize > max) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 20);
      encoder.addEventListener?.(
        'dequeue',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }
}

const MPEG1_L3_BITRATES = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const MPEG2_L3_BITRATES = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000];
const MPEG2_SAMPLE_RATES = [22050, 24000, 16000];
const MPEG25_SAMPLE_RATES = [11025, 12000, 8000];

interface Mp3FrameInfo {
  frameSize: number;
  sampleRate: number;
  samplesPerFrame: number;
  channels: number;
}

function parseMp3FrameHeader(bytes: Uint8Array, offset: number): Mp3FrameInfo | null {
  if (offset + 4 > bytes.length) return null;
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];

  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const versionId = (b1 >> 3) & 0x03; // 0=2.5, 1=reserved, 2=2, 3=1
  const layer = (b1 >> 1) & 0x03; // 1=Layer III
  if (versionId === 1 || layer !== 1) return null;

  const bitrateIdx = (b2 >> 4) & 0x0f;
  const sampleRateIdx = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;
  const channelMode = (b3 >> 6) & 0x03;

  if (bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) return null;

  const isMpeg1 = versionId === 3;
  const bitrateKbps = isMpeg1
    ? MPEG1_L3_BITRATES[bitrateIdx]
    : MPEG2_L3_BITRATES[bitrateIdx];
  const sampleRate =
    versionId === 3
      ? MPEG1_SAMPLE_RATES[sampleRateIdx]
      : versionId === 2
        ? MPEG2_SAMPLE_RATES[sampleRateIdx]
        : MPEG25_SAMPLE_RATES[sampleRateIdx];

  if (!bitrateKbps || !sampleRate) return null;

  const samplesPerFrame = isMpeg1 ? 1152 : 576;
  const coeff = isMpeg1 ? 144000 : 72000;
  const frameSize = Math.floor((coeff * bitrateKbps) / sampleRate) + padding;
  if (frameSize < 24) return null;

  return {
    frameSize,
    sampleRate,
    samplesPerFrame,
    channels: channelMode === 3 ? 1 : 2,
  };
}

function getId3v2Size(header: Uint8Array): number {
  if (
    header.length >= 10 &&
    header[0] === 0x49 &&
    header[1] === 0x44 &&
    header[2] === 0x33
  ) {
    const size =
      ((header[6] & 0x7f) << 21) |
      ((header[7] & 0x7f) << 14) |
      ((header[8] & 0x7f) << 7) |
      (header[9] & 0x7f);
    return 10 + size;
  }
  return 0;
}

export interface Mp3FrameIndex {
  frames: Array<{ offset: number; size: number; startSec: number; durSec: number }>;
  sampleRate: number;
  channels: number;
  duration: number;
}

const mp3IndexCache = new WeakMap<Blob, Promise<Mp3FrameIndex | null>>();

/**
 * Scans MPEG-1/2/2.5 Layer III frame boundaries in small Blob slices without decoding audio into RAM.
 * Results are cached per Blob so waveform peak generation, playback, and export share one scan.
 */
export function indexMp3Frames(blob: Blob): Promise<Mp3FrameIndex | null> {
  const cached = mp3IndexCache.get(blob);
  if (cached) return cached;
  const pending = scanMp3FramesUncached(blob).catch((err) => {
    mp3IndexCache.delete(blob);
    throw err;
  });
  mp3IndexCache.set(blob, pending);
  return pending;
}

async function scanMp3FramesUncached(blob: Blob): Promise<Mp3FrameIndex | null> {
  const headSlice = new Uint8Array(await blob.slice(0, Math.min(blob.size, 65536)).arrayBuffer());
  let pos = getId3v2Size(headSlice);
  const frames: Array<{ offset: number; size: number; startSec: number; durSec: number }> = [];
  let sampleRate = 44100;
  let channels = 1;
  let timeCursor = 0;

  // Locate first valid frame sync (check next frame also aligns)
  const searchBuf = new Uint8Array(
    await blob.slice(pos, Math.min(blob.size, pos + 262144)).arrayBuffer(),
  );
  let firstOffset = -1;
  for (let i = 0; i < searchBuf.length - 4; i++) {
    const info = parseMp3FrameHeader(searchBuf, i);
    if (info && i + info.frameSize + 4 <= searchBuf.length) {
      const next = parseMp3FrameHeader(searchBuf, i + info.frameSize);
      if (next) {
        // Check if Xing / Info VBR header frame -> still valid MPEG frame, skip in audio index if Xing
        firstOffset = pos + i;
        sampleRate = info.sampleRate;
        channels = info.channels;
        break;
      }
    }
  }
  if (firstOffset < 0) return null;

  pos = firstOffset;
  const CHUNK_BYTES = 1024 * 1024;
  let deadline = performance.now() + 35;

  while (pos + 4 < blob.size) {
    const sliceEnd = Math.min(blob.size, pos + CHUNK_BYTES);
    const buf = new Uint8Array(await blob.slice(pos, sliceEnd).arrayBuffer());
    let local = 0;
    let progressed = false;

    while (local + 4 <= buf.length) {
      const info = parseMp3FrameHeader(buf, local);
      if (!info) {
        local += 1;
        continue;
      }
      if (local + info.frameSize > buf.length) {
        if (sliceEnd === blob.size) {
          local = buf.length;
        }
        break;
      }

      // Skip Xing / Info metadata frame on frame 0
      const isXingFrame =
        frames.length === 0 &&
        local + 40 < buf.length &&
        ((buf[local + 36] === 0x58 && buf[local + 37] === 0x69) || // Xi
          (buf[local + 21] === 0x58 && buf[local + 22] === 0x69) ||
          (buf[local + 36] === 0x49 && buf[local + 37] === 0x6e) || // In
          (buf[local + 21] === 0x49 && buf[local + 22] === 0x6e));

      const durSec = info.samplesPerFrame / info.sampleRate;
      if (!isXingFrame) {
        frames.push({
          offset: pos + local,
          size: info.frameSize,
          startSec: timeCursor,
          durSec,
        });
        timeCursor += durSec;
      }
      local += info.frameSize;
      progressed = true;
    }

    if (sliceEnd >= blob.size) break;
    pos += progressed ? local : Math.max(1, local - 4);

    if (performance.now() >= deadline) {
      await yieldToMain();
      deadline = performance.now() + 35;
    }
  }

  if (frames.length < 10) return null;
  return { frames, sampleRate, channels, duration: timeCursor };
}

/**
 * Binary-searches the MPEG frame covering targetSec in O(log N).
 */
export function findMp3FrameAtTime(
  frames: Mp3FrameIndex['frames'],
  targetSec: number,
): number {
  if (frames.length === 0) return 0;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const f = frames[mid];
    if (targetSec < f.startSec) {
      hi = mid - 1;
    } else if (targetSec >= f.startSec + f.durSec) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return Math.max(0, Math.min(frames.length - 1, lo));
}

export interface DecodedMp3Slice {
  buffer: AudioBuffer;
  sliceStartSec: number;
  sliceEndSec: number;
  bufferOffsetSec: number;
}

/**
 * Decodes an arbitrary [startSec, startSec + durationSec] slice of an MP3 Blob using frame-exact byte slicing.
 * Prepends 3 bit-reservoir warmup frames and compensates decoder filterbank priming padding.
 */
export async function decodeMp3Slice(
  blob: Blob,
  index: Mp3FrameIndex,
  startSec: number,
  durationSec: number,
  ctx: BaseAudioContext,
): Promise<DecodedMp3Slice | null> {
  const { frames } = index;
  if (frames.length === 0) return null;

  const safeStart = Math.max(0, Math.min(index.duration - 0.05, startSec));
  const firstIdx = findMp3FrameAtTime(frames, safeStart);
  const chunkStartSec = frames[firstIdx].startSec;
  const endTargetSec = Math.min(index.duration, chunkStartSec + Math.max(1, durationSec));
  const endIdx = Math.max(
    firstIdx,
    Math.min(frames.length - 1, findMp3FrameAtTime(frames, endTargetSec)),
  );

  const warmupIdx = Math.max(0, firstIdx - 3);
  const warmupDur =
    firstIdx > warmupIdx ? frames[firstIdx].startSec - frames[warmupIdx].startSec : 0;
  const rawSpanSec =
    frames[endIdx].startSec + frames[endIdx].durSec - frames[warmupIdx].startSec;

  const byteStart = frames[warmupIdx].offset;
  const byteEnd = frames[endIdx].offset + frames[endIdx].size;
  const bytes = await blob.slice(byteStart, byteEnd).arrayBuffer();
  const buffer = await ctx.decodeAudioData(bytes);

  // Chrome MP3 decodeAudioData retains ~529–1634 filterbank priming samples ahead of concatenated frames
  const primingPadSec = Math.max(0, Math.min(0.085, buffer.duration - rawSpanSec));
  const bufferOffsetSec = Math.min(
    Math.max(0, buffer.duration - 0.05),
    warmupDur + primingPadSec,
  );
  const sliceEndSec = frames[endIdx].startSec + frames[endIdx].durSec;

  return {
    buffer,
    sliceStartSec: chunkStartSec,
    sliceEndSec,
    bufferOffsetSec,
  };
}

function downmixToMono(buffer: AudioBuffer): Float32Array {
  if (buffer.numberOfChannels === 1) {
    return buffer.getChannelData(0);
  }
  const len = buffer.length;
  const mono = new Float32Array(len);
  const chCount = buffer.numberOfChannels;
  for (let ch = 0; ch < chCount; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      mono[i] += data[i] / chCount;
    }
  }
  return mono;
}

function accumulatePeaksIntoBuckets(
  samples: Float32Array,
  sampleRate: number,
  chunkStartSec: number,
  peaksPerSecond: number,
  minArr: Float32Array,
  maxArr: Float32Array,
  skipInitialSec = 0,
): void {
  const startSample = Math.floor(skipInitialSec * sampleRate);
  for (let i = startSample; i < samples.length; i++) {
    const t = chunkStartSec + (i - startSample) / sampleRate;
    const bucket = Math.floor(t * peaksPerSecond);
    if (bucket < 0 || bucket >= minArr.length) continue;
    const v = samples[i];
    if (v < minArr[bucket]) minArr[bucket] = v;
    if (v > maxArr[bucket]) maxArr[bucket] = v;
  }
}

interface WavLayout {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataOffset: number;
  dataSize: number;
}

/** Reads a PCM / float WAV's format and where its sample data starts; null for anything else. */
async function readWavLayout(blob: Blob): Promise<WavLayout | null> {
  const headerBuf = await blob.slice(0, Math.min(blob.size, 65536)).arrayBuffer();
  const view = new DataView(headerBuf);
  if (
    view.byteLength < 44 ||
    view.getUint32(0, false) !== 0x52494646 ||
    view.getUint32(8, false) !== 0x57415645
  ) {
    return null;
  }
  let offset = 12;
  const layout: WavLayout = { audioFormat: 1, channels: 1, sampleRate: 44100, bitsPerSample: 16, dataOffset: -1, dataSize: 0 };
  while (offset + 8 <= view.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 0x666d7420) {
      layout.audioFormat = view.getUint16(offset + 8, true);
      layout.channels = view.getUint16(offset + 10, true);
      layout.sampleRate = view.getUint32(offset + 12, true);
      layout.bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 0x64617461) {
      layout.dataOffset = offset + 8;
      layout.dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (layout.dataOffset < 0) return null;
  const pcm16 = layout.audioFormat === 1 && layout.bitsPerSample === 16;
  const float32 = layout.audioFormat === 3 && layout.bitsPerSample === 32;
  if (!pcm16 && !float32) return null;
  if (layout.channels < 1 || layout.sampleRate < 1) return null;
  return layout;
}

/**
 * Reads only [startSec, endSec) of a 16-bit PCM or 32-bit float WAV straight from its bytes,
 * resampled to `targetSampleRate`. Null if the blob isn't such a WAV.
 */
async function decodeWavRange(
  blob: Blob,
  startSec: number,
  endSec: number,
  targetSampleRate: number,
): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number } | null> {
  const w = await readWavLayout(blob);
  if (!w) return null;
  const bytesPerSample = w.bitsPerSample / 8;
  const frameAlign = w.channels * bytesPerSample;
  const totalFrames = Math.floor(Math.min(w.dataSize || Infinity, blob.size - w.dataOffset) / frameAlign);
  const totalSamples = Math.ceil((endSec - startSec) * targetSampleRate);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Source frames needed (one extra for interpolation)
  const firstFrame = Math.max(0, Math.floor(startSec * w.sampleRate));
  const lastFrame = Math.min(totalFrames, Math.ceil(endSec * w.sampleRate) + 2);
  if (lastFrame <= firstFrame) return { left, right, sampleRate: targetSampleRate };
  const bytes = await blob
    .slice(w.dataOffset + firstFrame * frameAlign, w.dataOffset + lastFrame * frameAlign)
    .arrayBuffer();
  const view = new DataView(bytes);
  const frames = Math.floor(bytes.byteLength / frameAlign);
  const srcL = new Float32Array(frames);
  const srcR = new Float32Array(frames);
  const stereo = w.channels > 1;
  for (let f = 0; f < frames; f++) {
    const base = f * frameAlign;
    if (bytesPerSample === 2) {
      srcL[f] = view.getInt16(base, true) / 32768;
      srcR[f] = stereo ? view.getInt16(base + 2, true) / 32768 : srcL[f];
    } else {
      srcL[f] = view.getFloat32(base, true);
      srcR[f] = stereo ? view.getFloat32(base + 4, true) : srcL[f];
    }
  }

  const ratio = w.sampleRate / targetSampleRate;
  for (let i = 0; i < totalSamples; i++) {
    const pos = (startSec + i / targetSampleRate) * w.sampleRate - firstFrame;
    // Same rate: take the nearest frame (flooring let float error pick the previous one)
    const i0 = ratio === 1 ? Math.round(pos) : Math.floor(pos + 1e-7);
    if (i0 < 0 || i0 >= frames) continue;
    const i1 = Math.min(frames - 1, i0 + 1);
    const frac = ratio === 1 ? 0 : pos - i0;
    left[i] = srcL[i0] * (1 - frac) + srcL[i1] * frac;
    right[i] = srcR[i0] * (1 - frac) + srcR[i1] * frac;
  }
  return { left, right, sampleRate: targetSampleRate };
}

async function computeWavPeaksStreamed(
  blob: Blob,
  projectId: string,
  peaksPerSecond: number,
  onProgress?: (p: number) => void,
): Promise<WaveformPeaksData | null> {
  const headerBuf = await blob.slice(0, Math.min(blob.size, 65536)).arrayBuffer();
  const view = new DataView(headerBuf);
  if (
    view.byteLength < 44 ||
    view.getUint32(0, false) !== 0x52494646 ||
    view.getUint32(8, false) !== 0x57415645
  ) {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= view.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 0x666d7420) {
      // 'fmt '
      audioFormat = view.getUint16(offset + 8, true);
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 0x64617461) {
      // 'data'
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || (audioFormat !== 1 && audioFormat !== 3)) return null;
  const bytesPerSample = bitsPerSample / 8;
  const frameAlign = channels * bytesPerSample;
  if (!frameAlign) return null;

  const totalFrames = Math.floor(Math.min(dataSize, blob.size - dataOffset) / frameAlign);
  const duration = totalFrames / sampleRate;
  const bucketCount = Math.max(1, Math.ceil(duration * peaksPerSecond));
  const minArr = new Float32Array(bucketCount).fill(1);
  const maxArr = new Float32Array(bucketCount).fill(-1);

  const CHUNK_FRAMES = sampleRate * 15; // 15s PCM slices
  let processedFrames = 0;

  while (processedFrames < totalFrames) {
    const framesToRead = Math.min(CHUNK_FRAMES, totalFrames - processedFrames);
    const byteStart = dataOffset + processedFrames * frameAlign;
    const byteEnd = byteStart + framesToRead * frameAlign;
    const slice = await blob.slice(byteStart, byteEnd).arrayBuffer();
    const dv = new DataView(slice);

    for (let f = 0; f < framesToRead; f++) {
      let sum = 0;
      for (let ch = 0; ch < channels; ch++) {
        const pos = f * frameAlign + ch * bytesPerSample;
        if (audioFormat === 3 && bitsPerSample === 32) {
          sum += dv.getFloat32(pos, true);
        } else if (bitsPerSample === 16) {
          sum += dv.getInt16(pos, true) / 32768;
        } else if (bitsPerSample === 24) {
          const b0 = dv.getUint8(pos);
          const b1 = dv.getUint8(pos + 1);
          const b2 = dv.getInt8(pos + 2);
          sum += ((b2 << 16) | (b1 << 8) | b0) / 8388608;
        } else if (bitsPerSample === 8) {
          sum += (dv.getUint8(pos) - 128) / 128;
        }
      }
      const monoVal = sum / channels;
      const t = (processedFrames + f) / sampleRate;
      const bucket = Math.floor(t * peaksPerSecond);
      if (bucket >= 0 && bucket < bucketCount) {
        if (monoVal < minArr[bucket]) minArr[bucket] = monoVal;
        if (monoVal > maxArr[bucket]) maxArr[bucket] = monoVal;
      }
    }

    processedFrames += framesToRead;
    onProgress?.(Math.min(1, processedFrames / totalFrames));
    await yieldToMain();
  }

  for (let i = 0; i < bucketCount; i++) {
    if (minArr[i] > maxArr[i]) {
      minArr[i] = 0;
      maxArr[i] = 0;
    }
  }

  return {
    projectId,
    peaksPerSecond,
    min: minArr,
    max: maxArr,
    duration,
  };
}

/**
 * Computes mono waveform peaks in memory-bounded chunks without holding a 90-min decoded PCM buffer in RAM.
 */
export async function computeWaveformPeaks(
  blob: Blob,
  projectId: string,
  peaksPerSecond = 80,
  onProgress?: (progress: number) => void,
): Promise<{ peaks: WaveformPeaksData; duration: number; sampleRate: number; channels: number }> {
  // 1. Streaming WAV fast path (zero AudioContext buffer allocation)
  const wavPeaks = await computeWavPeaksStreamed(blob, projectId, peaksPerSecond, onProgress);
  if (wavPeaks) {
    return { peaks: wavPeaks, duration: wavPeaks.duration, sampleRate: 48000, channels: 1 };
  }

  // 2. Chunked MPEG Layer-3 frame-sliced decoding (~45s per chunk -> <15MB RAM peak)
  const mp3Index = await indexMp3Frames(blob);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();

  try {
    if (mp3Index && mp3Index.frames.length > 0) {
      const { frames, duration, sampleRate, channels } = mp3Index;
      const bucketCount = Math.max(1, Math.ceil(duration * peaksPerSecond));
      const minArr = new Float32Array(bucketCount).fill(1);
      const maxArr = new Float32Array(bucketCount).fill(-1);

      const CHUNK_SEC = 45;
      let startIdx = 0;

      while (startIdx < frames.length) {
        const chunkStartSec = frames[startIdx].startSec;
        let endIdx = startIdx;
        while (
          endIdx < frames.length - 1 &&
          frames[endIdx].startSec - chunkStartSec < CHUNK_SEC
        ) {
          endIdx++;
        }

        // Prepend 2 warmup frames for MP3 bit-reservoir stability
        const warmupIdx = Math.max(0, startIdx - 2);
        const warmupDur =
          startIdx > warmupIdx
            ? frames[startIdx].startSec - frames[warmupIdx].startSec
            : 0;

        const byteStart = frames[warmupIdx].offset;
        const byteEnd = frames[endIdx].offset + frames[endIdx].size;
        const chunkBytes = await blob.slice(byteStart, byteEnd).arrayBuffer();

        try {
          const decoded = await ctx.decodeAudioData(chunkBytes);
          const mono = downmixToMono(decoded);
          accumulatePeaksIntoBuckets(
            mono,
            decoded.sampleRate,
            chunkStartSec,
            peaksPerSecond,
            minArr,
            maxArr,
            warmupDur,
          );
        } catch {
          // If one chunk fails MP3 frame slicing, fall through to scoped full decode below
          throw new Error('CHUNK_FALLBACK');
        }

        startIdx = endIdx + 1;
        onProgress?.(Math.min(0.99, startIdx / frames.length));
        await yieldToMain();
      }

      for (let i = 0; i < bucketCount; i++) {
        if (minArr[i] > maxArr[i]) {
          minArr[i] = 0;
          maxArr[i] = 0;
        }
      }
      onProgress?.(1);
      return {
        peaks: { projectId, peaksPerSecond, min: minArr, max: maxArr, duration },
        duration,
        sampleRate,
        channels,
      };
    }
  } catch (err) {
    if ((err as Error).message !== 'CHUNK_FALLBACK') {
      // Fallback below
    }
  }

  // 3. Scoped fallback for M4A/AAC or irregular files: decode once, downsample immediately, release buffer
  try {
    const rawBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(rawBuf);
    const duration = decoded.duration;
    const sampleRate = decoded.sampleRate;
    const channels = decoded.numberOfChannels;
    const bucketCount = Math.max(1, Math.ceil(duration * peaksPerSecond));
    const minArr = new Float32Array(bucketCount).fill(1);
    const maxArr = new Float32Array(bucketCount).fill(-1);

    const mono = downmixToMono(decoded);
    accumulatePeaksIntoBuckets(mono, sampleRate, 0, peaksPerSecond, minArr, maxArr, 0);

    for (let i = 0; i < bucketCount; i++) {
      if (minArr[i] > maxArr[i]) {
        minArr[i] = 0;
        maxArr[i] = 0;
      }
    }
    onProgress?.(1);
    return {
      peaks: { projectId, peaksPerSecond, min: minArr, max: maxArr, duration },
      duration,
      sampleRate,
      channels,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Decodes only the audio needed for export (either chunked MP3 or scoped clipRange slice) into mono/stereo PCM.
 */
export async function decodeAudioRangeForExport(
  blob: Blob,
  startSec: number,
  endSec: number,
  targetSampleRate = 48000,
): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number }> {
  const safeStart = Math.max(0, startSec);
  const safeEnd = Math.max(safeStart + 0.1, endSec);
  // WAV (e.g. audio extracted from a video): read just the requested bytes, no full decode
  const wav = await decodeWavRange(blob, safeStart, safeEnd, targetSampleRate);
  if (wav) return wav;

  const totalSamples = Math.ceil((safeEnd - safeStart) * targetSampleRate);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const mp3Index = await indexMp3Frames(blob);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx({ sampleRate: targetSampleRate });

  try {
    if (mp3Index && mp3Index.frames.length > 0) {
      const { frames } = mp3Index;
      let firstIdx = frames.findIndex((f) => f.startSec + f.durSec >= safeStart);
      if (firstIdx < 0) firstIdx = 0;

      let curIdx = firstIdx;
      const CHUNK_SEC = 45;

      while (curIdx < frames.length && frames[curIdx].startSec < safeEnd) {
        const chunkStartSec = frames[curIdx].startSec;
        let endIdx = curIdx;
        while (
          endIdx < frames.length - 1 &&
          frames[endIdx].startSec - chunkStartSec < CHUNK_SEC &&
          frames[endIdx].startSec < safeEnd
        ) {
          endIdx++;
        }

        const warmupIdx = Math.max(0, curIdx - 3);
        const warmupDur =
          curIdx > warmupIdx
            ? frames[curIdx].startSec - frames[warmupIdx].startSec
            : 0;

        const chunkBytes = await blob
          .slice(frames[warmupIdx].offset, frames[endIdx].offset + frames[endIdx].size)
          .arrayBuffer();
        const decoded = await ctx.decodeAudioData(chunkBytes);
        const sr = decoded.sampleRate;
        const chL = decoded.getChannelData(0);
        const chR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : chL;
        const skipSamples = Math.floor(warmupDur * sr);
        const validLen = Math.max(0, decoded.length - skipSamples);

        if (validLen > 0) {
          const sliceEndSec = chunkStartSec + validLen / sr;
          const outStart = Math.max(
            0,
            Math.ceil((chunkStartSec - safeStart) * targetSampleRate),
          );
          const outEnd = Math.min(
            totalSamples,
            Math.floor((sliceEndSec - safeStart) * targetSampleRate),
          );

          for (let outIdx = outStart; outIdx < outEnd; outIdx++) {
            const t = safeStart + outIdx / targetSampleRate;
            const localPos = skipSamples + (t - chunkStartSec) * sr;
            const i0 = Math.floor(localPos);
            if (i0 < skipSamples || i0 >= decoded.length) continue;
            const i1 = Math.min(decoded.length - 1, i0 + 1);
            const frac = localPos - i0;
            left[outIdx] = chL[i0] * (1 - frac) + chL[i1] * frac;
            right[outIdx] = chR[i0] * (1 - frac) + chR[i1] * frac;
          }
        }

        curIdx = endIdx + 1;
        await yieldToMain();
      }

      return { left, right, sampleRate: targetSampleRate };
    }

    // Fallback: decode full blob inside scoped context, extract only [safeStart, safeEnd] via zero-dropout interpolation
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const sr = decoded.sampleRate;
    const chL = decoded.getChannelData(0);
    const chR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : chL;

    if (sr === targetSampleRate) {
      const srcOffset = Math.max(0, Math.round(safeStart * sr));
      const copyCount = Math.min(totalSamples, Math.max(0, decoded.length - srcOffset));
      if (copyCount > 0) {
        left.set(chL.subarray(srcOffset, srcOffset + copyCount), 0);
        right.set(chR.subarray(srcOffset, srcOffset + copyCount), 0);
      }
    } else {
      for (let outIdx = 0; outIdx < totalSamples; outIdx++) {
        const srcPos = (safeStart + outIdx / targetSampleRate) * sr;
        const i0 = Math.floor(srcPos);
        if (i0 < 0 || i0 >= decoded.length) continue;
        const i1 = Math.min(decoded.length - 1, i0 + 1);
        const frac = srcPos - i0;
        left[outIdx] = chL[i0] * (1 - frac) + chL[i1] * frac;
        right[outIdx] = chR[i0] * (1 - frac) + chR[i1] * frac;
      }
    }

    return { left, right, sampleRate: targetSampleRate };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Computes gain envelope at sourceTime for live cut skipping and 1.5s end fade-out.
 */
export function computePlaybackGainAndSkipTarget(
  sourceTime: number,
  cuts: Cut[],
  clipRange: { start: number; end: number },
  viewMode: 'withCuts' | 'original',
): { gain: number; skipToSec: number | null; reachedEnd: boolean } {
  if (sourceTime >= clipRange.end - 0.01) {
    return { gain: 0, skipToSec: null, reachedEnd: true };
  }

  let gain = 1;
  const fadeStart = clipRange.end - 1.5;
  if (sourceTime > fadeStart && clipRange.end > 1.5) {
    gain = Math.max(0, Math.min(1, (clipRange.end - sourceTime) / 1.5));
  }

  if (viewMode === 'withCuts') {
    const activeCuts = getActiveCutIntervals(cuts, clipRange);
    for (const c of activeCuts) {
      if (sourceTime >= c.start - 0.018 && sourceTime < c.end) {
        if (sourceTime >= c.start) {
          return { gain: 0, skipToSec: c.end, reachedEnd: false };
        }
        const duck = Math.max(0, (c.start - sourceTime) / 0.018);
        gain = Math.min(gain, duck);
      } else if (sourceTime >= c.end && sourceTime < c.end + 0.03) {
        const rise = Math.min(1, (sourceTime - c.end) / 0.03);
        gain = Math.min(gain, rise);
      }
    }
  }

  return { gain, skipToSec: null, reachedEnd: false };
}
