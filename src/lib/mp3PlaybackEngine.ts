import type { Cut } from '../types/project';
import {
  decodeMp3Slice,
  indexMp3Frames,
  type DecodedMp3Slice,
  type Mp3FrameIndex,
} from './audioEngine';
import { getActiveCutIntervals } from './timeMap';

export interface PlaybackScheduleOpts {
  cuts: Cut[];
  clipRange: { start: number; end: number };
  viewMode: 'withCuts' | 'original';
  rate: number;
}

interface ScheduledSegment {
  ctxStart: number;
  ctxEnd: number;
  srcStart: number;
  srcEnd: number;
  rate: number;
  isCutJump: boolean;
  nextCursor: number;
  node: AudioBufferSourceNode;
  gain: GainNode;
}

const BUCKET_STEP_SEC = 20;
const BUCKET_SLICE_SEC = 27;
const MAX_CACHED_SLICES = 6;
const SCHEDULE_LOOKAHEAD_SEC = 5.0;
const CUT_CROSSFADE_SEC = 0.015;

export function buildCutsScheduleSignature(
  cuts: Cut[],
  clipRange: { start: number; end: number },
  viewMode: 'withCuts' | 'original',
): string {
  const rangePart = `${clipRange.start.toFixed(3)}:${clipRange.end.toFixed(3)}:${viewMode}`;
  if (viewMode !== 'withCuts') return rangePart;
  const active = getActiveCutIntervals(cuts, clipRange);
  return `${rangePart}|${active.map((c) => `${c.start.toFixed(3)}-${c.end.toFixed(3)}`).join(',')}`;
}

export function resolveKeptPlaybackTime(
  sourceSec: number,
  cuts: Cut[],
  clipRange: { start: number; end: number },
  viewMode: 'withCuts' | 'original',
): number {
  const clipped = Math.max(0, Math.min(clipRange.end, sourceSec));
  if (viewMode !== 'withCuts') return clipped;
  const active = getActiveCutIntervals(cuts, clipRange);
  for (const c of active) {
    if (clipped >= c.start - 0.002 && clipped < c.end) {
      return Math.min(clipRange.end, c.end);
    }
  }
  return clipped;
}

/**
 * Sample-accurate, frame-indexed WebAudio player for MP3 blobs.
 * Decodes small sliding chunks on demand and schedules cut jumps directly on the
 * AudioContext hardware sample clock so long MP3s never suffer `<audio>` byte-seek drift
 * or hardware-latency cut-reentry loops.
 */
export class Mp3PlaybackController {
  private readonly blob: Blob;
  private index: Mp3FrameIndex | null = null;
  private indexPromise: Promise<Mp3FrameIndex | null>;
  private disposed = false;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sliceCache = new Map<number, DecodedMp3Slice>();
  private inflight = new Map<number, Promise<DecodedMp3Slice | null>>();

  private playing = false;
  private playSessionGen = 0;
  private pausedSrcSec = 0;
  private sessionStartCtxTime = 0;
  private scheduledUntilCtx = 0;
  private scheduledUntilSrc = 0;
  private nextAfterCutJump = false;
  private waitingForDecode = false;
  private schedulingInFlight = false;
  private currentOpts: PlaybackScheduleOpts | null = null;
  private lastCutsSig = '';
  private segments: ScheduledSegment[] = [];
  private passiveWarmupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(blob: Blob) {
    this.blob = blob;
    this.indexPromise = indexMp3Frames(blob).then((idx) => {
      if (!this.disposed) this.index = idx;
      return idx;
    });
  }

  public async ensureReady(): Promise<boolean> {
    if (this.disposed) return false;
    const idx = this.index ?? (await this.indexPromise);
    return Boolean(!this.disposed && idx && idx.frames.length > 0);
  }

  public isReady(): boolean {
    return Boolean(!this.disposed && this.index && this.index.frames.length > 0);
  }

  private getOrCreateCtx(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const sampleRate = this.index?.sampleRate || 48000;
      this.ctx = new Ctx({ sampleRate });
      this.masterGain = this.ctx.createGain();
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private clearActiveNodes(fadeOutSec = 0.004) {
    const ctx = this.ctx;
    const now = ctx?.currentTime ?? 0;
    for (const seg of this.segments) {
      try {
        if (ctx) {
          seg.gain.gain.cancelScheduledValues(now);
          seg.gain.gain.setTargetAtTime(0, now, Math.max(0.002, fadeOutSec * 0.4));
          seg.node.stop(now + fadeOutSec + 0.015);
        } else {
          seg.node.stop();
        }
      } catch {
        // Ignore already-stopped source nodes
      }
    }
    this.segments = [];
  }

  private getSlice(bucket: number): Promise<DecodedMp3Slice | null> {
    const cached = this.sliceCache.get(bucket);
    if (cached) {
      // Refresh LRU position
      this.sliceCache.delete(bucket);
      this.sliceCache.set(bucket, cached);
      return Promise.resolve(cached);
    }
    const pending = this.inflight.get(bucket);
    if (pending) return pending;

    const index = this.index;
    if (!index || this.disposed) return Promise.resolve(null);

    const ctx = this.getOrCreateCtx();
    const startSec = bucket * BUCKET_STEP_SEC;
    const job = decodeMp3Slice(this.blob, index, startSec, BUCKET_SLICE_SEC, ctx)
      .then((res) => {
        this.inflight.delete(bucket);
        if (res && !this.disposed) {
          if (this.sliceCache.size >= MAX_CACHED_SLICES) {
            const oldestKey = this.sliceCache.keys().next().value;
            if (oldestKey !== undefined) this.sliceCache.delete(oldestKey);
          }
          this.sliceCache.set(bucket, res);
        }
        return res;
      })
      .catch(() => {
        this.inflight.delete(bucket);
        return null;
      });
    this.inflight.set(bucket, job);
    return job;
  }

  private pickCachedBucketFor(srcSec: number, minTailSec = 4.0): number | null {
    const totalDur = this.index?.duration ?? 0;
    const effectiveTail = Math.min(minTailSec, Math.max(0.1, totalDur - srcSec - 0.1));
    for (const [b, slice] of this.sliceCache.entries()) {
      if (srcSec >= slice.sliceStartSec + 0.005 && srcSec + effectiveTail <= slice.sliceEndSec) {
        return b;
      }
    }
    return null;
  }

  private getTargetBucketFor(srcSec: number): number {
    const cached = this.pickCachedBucketFor(srcSec, 4.0);
    if (cached !== null) return cached;
    return Math.max(0, Math.floor(srcSec / BUCKET_STEP_SEC));
  }

  private computeNextBoundary(
    srcStart: number,
    sliceEndSec: number,
    opts: PlaybackScheduleOpts,
  ): { segEnd: number; nextCursor: number; isCutJump: boolean } {
    const totalDur = this.index?.duration ?? opts.clipRange.end;
    const rangeEnd = Math.min(opts.clipRange.end, totalDur);
    const sliceLimit = sliceEndSec >= rangeEnd - 0.25 ? rangeEnd : sliceEndSec - 0.2;
    const rawLimit = Math.max(srcStart + 0.05, Math.min(rangeEnd, sliceLimit));

    if (opts.viewMode === 'withCuts') {
      const active = getActiveCutIntervals(opts.cuts, opts.clipRange);
      const nextCut = active.find((c) => c.start > srcStart + 0.002);
      if (nextCut && nextCut.start <= rawLimit + 0.001) {
        const segEnd = Math.max(srcStart + 0.02, Math.min(rangeEnd, nextCut.start));
        const nextCursor = Math.min(rangeEnd, nextCut.end);
        return { segEnd, nextCursor, isCutJump: true };
      }
    }

    return { segEnd: rawLimit, nextCursor: rawLimit, isCutJump: false };
  }

  public async playFrom(sourceSec: number, opts: PlaybackScheduleOpts): Promise<void> {
    if (this.disposed) return;
    const ok = await this.ensureReady();
    if (!ok || this.disposed) return;

    if (this.passiveWarmupTimer !== null) {
      clearTimeout(this.passiveWarmupTimer);
      this.passiveWarmupTimer = null;
    }
    this.playSessionGen += 1;
    const gen = this.playSessionGen;
    this.clearActiveNodes(0.004);

    const startSrc = resolveKeptPlaybackTime(
      sourceSec,
      opts.cuts,
      opts.clipRange,
      opts.viewMode,
    );
    this.pausedSrcSec = startSrc;
    this.scheduledUntilSrc = startSrc;
    this.nextAfterCutJump = false;
    this.currentOpts = { ...opts };
    this.lastCutsSig = buildCutsScheduleSignature(opts.cuts, opts.clipRange, opts.viewMode);
    this.playing = true;
    this.waitingForDecode = true;

    const ctx = this.getOrCreateCtx();
    this.sessionStartCtxTime = ctx.currentTime + 0.01;
    this.scheduledUntilCtx = this.sessionStartCtxTime;

    await this.pumpSchedule(gen);
  }

  public seekWhilePaused(sourceSec: number): void {
    if (this.passiveWarmupTimer !== null) {
      clearTimeout(this.passiveWarmupTimer);
      this.passiveWarmupTimer = null;
    }
    this.playSessionGen += 1;
    this.playing = false;
    this.waitingForDecode = false;
    this.clearActiveNodes(0.003);
    this.pausedSrcSec = Math.max(0, sourceSec);
    // Debounce passive decode warmup so smooth 60fps playhead dragging stays instant
    if (this.isReady()) {
      const target = this.pausedSrcSec;
      this.passiveWarmupTimer = setTimeout(() => {
        this.passiveWarmupTimer = null;
        if (!this.disposed && !this.playing) {
          void this.getSlice(this.getTargetBucketFor(target));
        }
      }, 85);
    }
  }

  public async seekWhilePlaying(sourceSec: number, opts: PlaybackScheduleOpts): Promise<void> {
    await this.playFrom(sourceSec, opts);
  }

  public pause(): number {
    const sample = this.getPlaybackSample();
    if (this.passiveWarmupTimer !== null) {
      clearTimeout(this.passiveWarmupTimer);
      this.passiveWarmupTimer = null;
    }
    this.playSessionGen += 1;
    this.playing = false;
    this.waitingForDecode = false;
    this.pausedSrcSec = sample.sourceTimeSec;
    this.clearActiveNodes(0.005);
    return this.pausedSrcSec;
  }

  public sync(opts: PlaybackScheduleOpts): void {
    if (!this.playing || this.disposed) return;
    const prevOpts = this.currentOpts;
    const nextSig = buildCutsScheduleSignature(opts.cuts, opts.clipRange, opts.viewMode);
    const rateChanged = prevOpts ? Math.abs(prevOpts.rate - opts.rate) > 0.001 : false;
    const sigChanged = nextSig !== this.lastCutsSig;
    this.currentOpts = { ...opts };

    if (rateChanged || sigChanged) {
      const sample = this.getPlaybackSample();
      const target = resolveKeptPlaybackTime(
        sample.sourceTimeSec,
        opts.cuts,
        opts.clipRange,
        opts.viewMode,
      );
      void this.playFrom(target, opts);
      return;
    }

    this.applyEndFadeEnvelope(opts);
    void this.pumpSchedule(this.playSessionGen);
  }

  private applyEndFadeEnvelope(opts: PlaybackScheduleOpts): void {
    if (!this.ctx || !this.masterGain) return;
    const sample = this.getPlaybackSample();
    const fadeStart = opts.clipRange.end - 1.5;
    let gain = 1;
    if (opts.clipRange.end > 1.5 && sample.sourceTimeSec > fadeStart) {
      gain = Math.max(0, Math.min(1, (opts.clipRange.end - sample.sourceTimeSec) / 1.5));
    }
    this.masterGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
  }

  private async pumpSchedule(gen: number): Promise<void> {
    if (this.schedulingInFlight || !this.playing || gen !== this.playSessionGen || !this.currentOpts) {
      return;
    }
    this.schedulingInFlight = true;
    try {
      while (
        this.playing &&
        gen === this.playSessionGen &&
        this.currentOpts &&
        this.index
      ) {
        const ctx = this.getOrCreateCtx();
        const opts = this.currentOpts;
        const maxRange = Math.min(opts.clipRange.end, this.index.duration);
        if (this.scheduledUntilSrc >= maxRange - 0.01) {
          break;
        }
        const ahead = this.scheduledUntilCtx - ctx.currentTime;
        if (ahead >= SCHEDULE_LOOKAHEAD_SEC && !this.waitingForDecode) {
          break;
        }

        let activeSlice = await this.getSlice(this.getTargetBucketFor(this.scheduledUntilSrc));
        if (!this.playing || gen !== this.playSessionGen || !activeSlice || !this.currentOpts) {
          break;
        }

        const liveOpts = this.currentOpts;
        const keptSrc = resolveKeptPlaybackTime(
          this.scheduledUntilSrc,
          liveOpts.cuts,
          liveOpts.clipRange,
          liveOpts.viewMode,
        );
        if (keptSrc >= maxRange - 0.01) {
          this.scheduledUntilSrc = maxRange;
          break;
        }
        if (
          keptSrc >= activeSlice.sliceEndSec - 0.25 &&
          activeSlice.sliceEndSec < maxRange - 0.25
        ) {
          // Cut landed near tail of cached bucket; decode direct window anchored at keptSrc
          const directCtx = this.getOrCreateCtx();
          const direct = await decodeMp3Slice(
            this.blob,
            this.index,
            keptSrc,
            BUCKET_SLICE_SEC,
            directCtx,
          ).catch(() => null);
          if (!this.playing || gen !== this.playSessionGen || !direct) break;
          activeSlice = direct;
        }

        const liveCtx = this.getOrCreateCtx();
        const master = this.masterGain!;
        const { segEnd, nextCursor, isCutJump } = this.computeNextBoundary(
          keptSrc,
          activeSlice.sliceEndSec,
          liveOpts,
        );

        const segDurSrc = Math.max(0.02, segEnd - keptSrc);
        const segDurCtx = segDurSrc / liveOpts.rate;
        const segCtxStart = Math.max(liveCtx.currentTime + 0.008, this.scheduledUntilCtx);
        if (this.segments.length === 0) {
          this.sessionStartCtxTime = segCtxStart;
        }

        const bufOffset = Math.min(
          Math.max(0, activeSlice.buffer.duration - 0.04),
          activeSlice.bufferOffsetSec + Math.max(0, keptSrc - activeSlice.sliceStartSec),
        );

        const segGain = liveCtx.createGain();
        if (this.nextAfterCutJump) {
          segGain.gain.setValueAtTime(0, segCtxStart);
          segGain.gain.linearRampToValueAtTime(1, segCtxStart + CUT_CROSSFADE_SEC);
        } else {
          segGain.gain.setValueAtTime(1, segCtxStart);
        }
        if (isCutJump && segDurCtx > CUT_CROSSFADE_SEC * 1.5) {
          segGain.gain.setValueAtTime(1, segCtxStart + segDurCtx - CUT_CROSSFADE_SEC);
          segGain.gain.linearRampToValueAtTime(0, segCtxStart + segDurCtx);
        }

        const node = liveCtx.createBufferSource();
        node.buffer = activeSlice.buffer;
        node.playbackRate.setValueAtTime(liveOpts.rate, segCtxStart);
        node.connect(segGain);
        segGain.connect(master);

        const tailPad = isCutJump ? 0.004 : 0.002;
        const maxAvail = Math.max(0.02, activeSlice.buffer.duration - bufOffset);
        node.start(segCtxStart, bufOffset, Math.min(maxAvail, segDurSrc + tailPad * liveOpts.rate));
        node.stop(segCtxStart + segDurCtx + tailPad);

        this.segments.push({
          ctxStart: segCtxStart,
          ctxEnd: segCtxStart + segDurCtx,
          srcStart: keptSrc,
          srcEnd: segEnd,
          rate: liveOpts.rate,
          isCutJump,
          nextCursor,
          node,
          gain: segGain,
        });

        this.scheduledUntilCtx = segCtxStart + segDurCtx;
        this.scheduledUntilSrc = nextCursor;
        this.nextAfterCutJump = isCutJump;
        this.waitingForDecode = false;

        // Pre-warm next bucket / cut exit chunk asynchronously in parallel
        if (nextCursor < maxRange - 0.02) {
          void this.getSlice(this.getTargetBucketFor(nextCursor));
        }

        // Prune completed segments older than 1.5s
        while (
          this.segments.length > 4 &&
          this.segments[0].ctxEnd < liveCtx.currentTime - 1.5
        ) {
          this.segments.shift();
        }
      }
    } finally {
      this.schedulingInFlight = false;
    }
  }

  public getPlaybackSample(): {
    sourceTimeSec: number;
    waitingForDecode: boolean;
    reachedEnd: boolean;
  } {
    if (!this.playing || !this.ctx || !this.currentOpts) {
      return {
        sourceTimeSec: this.pausedSrcSec,
        waitingForDecode: false,
        reachedEnd: false,
      };
    }

    const opts = this.currentOpts;
    const hwLatency = Math.min(
      0.25,
      (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0),
    );
    const listenerCtx = Math.max(this.sessionStartCtxTime, this.ctx.currentTime - hwLatency);

    if (this.segments.length === 0) {
      return {
        sourceTimeSec: this.scheduledUntilSrc,
        waitingForDecode: this.waitingForDecode,
        reachedEnd: false,
      };
    }

    for (const seg of this.segments) {
      if (listenerCtx <= seg.ctxEnd + 0.0005) {
        const dt = Math.max(0, listenerCtx - seg.ctxStart);
        const src = Math.min(seg.srcEnd, seg.srcStart + dt * seg.rate);
        return { sourceTimeSec: src, waitingForDecode: false, reachedEnd: false };
      }
    }

    const last = this.segments[this.segments.length - 1];
    const maxEnd = Math.min(opts.clipRange.end, this.index?.duration ?? opts.clipRange.end);
    if (this.scheduledUntilSrc >= maxEnd - 0.01 && listenerCtx >= last.ctxEnd) {
      return {
        sourceTimeSec: maxEnd,
        waitingForDecode: false,
        reachedEnd: true,
      };
    }

    return {
      sourceTimeSec: this.scheduledUntilSrc,
      waitingForDecode: true,
      reachedEnd: false,
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.playing = false;
    if (this.passiveWarmupTimer !== null) {
      clearTimeout(this.passiveWarmupTimer);
      this.passiveWarmupTimer = null;
    }
    this.playSessionGen += 1;
    this.clearActiveNodes(0.002);
    this.sliceCache.clear();
    this.inflight.clear();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
    this.masterGain = null;
  }
}
