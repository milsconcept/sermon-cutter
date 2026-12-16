import { ArrayBufferTarget as Mp4Target, Muxer as Mp4Muxer } from 'mp4-muxer';
import type {
  AspectRatio,
  CustomAspectSize,
  Project,
  ReelDraft,
  ReelSegment,
} from '../types/project';
import { decodeAudioRangeForExport, waitForEncoderQueue, yieldToMain } from '../lib/audioEngine';
import { ensureFontsLoaded } from '../render/fontLoader';
import { syncVideoAssetToTime } from '../render/mediaCache';
import { renderFrame } from '../render/renderFrame';
import { prepareAutoHumanMasksAtTime } from '../vision/exportMaskPrep';
import { flushSpeakerCutouts, setSpeakerCutoutExportMode } from '../render/speakerCutout';
import { renderAudioTransitionWindow } from '../render/audioTransitions';
import { drawRoundedRectPath, getSafeMetrics, wrapWordsToLines } from '../render/textEffects';
import { renderSegmentTransition } from '../render/transitions';
import type { Canvas2DContext, ResolvedMediaAsset } from '../render/types';
import { clamp, easeOutCubic } from '../render/easing';
import { resolveExportDimensions, type ExportResolutionPreset } from './mp4Exporter';
import {
  keyFrameInterval,
  resolveH264EncoderConfig,
  videoBitrateFor,
  type ExportQuality,
} from './exportSettings';

export interface MappedReelSegment {
  segment: ReelSegment;
  index: number;
  reelStart: number;
  reelEnd: number;
  duration: number;
}

/**
 * Computes continuous cumulative Reel timeline intervals for an arbitrary (possibly non-chronological) segment list.
 */
export function buildReelTimelineMap(segments: ReelSegment[]): {
  mapped: MappedReelSegment[];
  totalDuration: number;
} {
  let cursor = 0;
  const mapped: MappedReelSegment[] = segments.map((segment, index) => {
    const dur = Math.max(0.2, segment.sourceEnd - segment.sourceStart);
    const entry: MappedReelSegment = {
      segment,
      index,
      reelStart: cursor,
      reelEnd: cursor + dur,
      duration: dur,
    };
    cursor += dur;
    return entry;
  });
  return { mapped, totalDuration: cursor };
}

/**
 * Maps any playback/export timestamp in [0, totalDuration] back to its source timestamp and active Reel segment.
 */
export function reelTimeToSourceTime(
  reelSec: number,
  segments: ReelSegment[],
): {
  sourceSec: number;
  segment: ReelSegment | null;
  segmentIndex: number;
  segmentElapsed: number;
  segmentDuration: number;
  totalDuration: number;
} {
  const { mapped, totalDuration } = buildReelTimelineMap(segments);
  if (mapped.length === 0) {
    return {
      sourceSec: 0,
      segment: null,
      segmentIndex: -1,
      segmentElapsed: 0,
      segmentDuration: 0,
      totalDuration: 0,
    };
  }
  const safeT = Math.max(0, Math.min(totalDuration, reelSec));
  for (const item of mapped) {
    const isLast = item.index === mapped.length - 1;
    if (isLast ? safeT <= item.reelEnd + 1e-6 : safeT < item.reelEnd - 1e-6) {
      const elapsed = Math.max(0, safeT - item.reelStart);
      return {
        sourceSec: item.segment.sourceStart + elapsed,
        segment: item.segment,
        segmentIndex: item.index,
        segmentElapsed: elapsed,
        segmentDuration: item.duration,
        totalDuration,
      };
    }
  }
  const last = mapped[mapped.length - 1];
  return {
    sourceSec: last.segment.sourceEnd,
    segment: last.segment,
    segmentIndex: last.index,
    segmentElapsed: last.duration,
    segmentDuration: last.duration,
    totalDuration,
  };
}

/**
 * Splices stereo PCM into the exact (potentially non-chronological) Reel segment sequence
 * with 120ms equal-power crossfades across jump cuts and a 1.0s fade-out.
 */
export function spliceOrderedSegmentsFromPcm(
  rangeLeft: Float32Array,
  rangeRight: Float32Array,
  rangeStartSec: number,
  sampleRate: number,
  segments: ReelSegment[],
): { left: Float32Array; right: Float32Array; durationSec: number } {
  const { mapped, totalDuration } = buildReelTimelineMap(segments);
  if (mapped.length === 0 || totalDuration <= 0) {
    return {
      left: new Float32Array(0),
      right: new Float32Array(0),
      durationSec: 0,
    };
  }

  const totalOutSamples = Math.max(1, Math.round(totalDuration * sampleRate));
  const outL = new Float32Array(totalOutSamples);
  const outR = new Float32Array(totalOutSamples);

  for (let i = 0; i < mapped.length; i++) {
    const item = mapped[i];
    const srcOffsetStart = Math.max(
      0,
      Math.round((item.segment.sourceStart - rangeStartSec) * sampleRate),
    );
    const dstOffsetStart = Math.round(item.reelStart * sampleRate);
    const segSamples = Math.max(
      0,
      Math.min(
        totalOutSamples - dstOffsetStart,
        Math.round(item.duration * sampleRate),
      ),
    );

    for (let s = 0; s < segSamples; s++) {
      const srcIdx = Math.min(rangeLeft.length - 1, srcOffsetStart + s);
      outL[dstOffsetStart + s] = rangeLeft[srcIdx] ?? 0;
      outR[dstOffsetStart + s] = rangeRight[srcIdx] ?? 0;
    }

    if (i < mapped.length - 1) {
      const next = mapped[i + 1];
      const nextAudioTrans = next.segment.audioTransitionIn;
      const transType = nextAudioTrans?.type ?? 'equal-power';
      if (transType === 'none') continue;
      const transSec = Math.min(
        nextAudioTrans?.durationSec ?? 0.12,
        item.duration * 0.45,
        next.duration * 0.45,
      );
      const transSamples = Math.max(64, Math.round(transSec * sampleRate));
      const halfTrans = Math.floor(transSamples / 2);
      const seamDst = dstOffsetStart + segSamples;
      const curTailSrc = Math.round((item.segment.sourceEnd - rangeStartSec) * sampleRate);
      const nextHeadSrc = Math.round((next.segment.sourceStart - rangeStartSec) * sampleRate);

      const outTailL = new Float32Array(transSamples);
      const outTailR = new Float32Array(transSamples);
      const inHeadL = new Float32Array(transSamples);
      const inHeadR = new Float32Array(transSamples);

      for (let k = 0; k < transSamples; k++) {
        const rel = k - halfTrans;
        const outIdx = Math.max(0, Math.min(rangeLeft.length - 1, curTailSrc + rel));
        const inIdx = Math.max(0, Math.min(rangeLeft.length - 1, nextHeadSrc + rel));
        outTailL[k] = rangeLeft[outIdx] ?? 0;
        outTailR[k] = rangeRight[outIdx] ?? 0;
        inHeadL[k] = rangeLeft[inIdx] ?? 0;
        inHeadR[k] = rangeRight[inIdx] ?? 0;
      }

      const blended = renderAudioTransitionWindow(
        outTailL,
        outTailR,
        inHeadL,
        inHeadR,
        sampleRate,
        transType,
      );

      for (let k = 0; k < transSamples; k++) {
        const dstPos = seamDst - halfTrans + k;
        if (dstPos < 0 || dstPos >= totalOutSamples) continue;
        outL[dstPos] = blended.left[k];
        outR[dstPos] = blended.right[k];
      }
    }
  }

  // Smooth 1.0s fade-out at end of Reel
  const fadeOutSamples = Math.min(totalOutSamples, Math.round(1.0 * sampleRate));
  const fadeStartIdx = totalOutSamples - fadeOutSamples;
  for (let i = 0; i < fadeOutSamples; i++) {
    const p = i / Math.max(1, fadeOutSamples - 1);
    const gain = 0.5 * (1 + Math.cos(Math.PI * p));
    outL[fadeStartIdx + i] *= gain;
    outR[fadeStartIdx + i] *= gain;
  }

  return { left: outL, right: outR, durationSec: totalDuration };
}

/**
 * Renders a single Reel frame combining the source timeline overlays with Context Bridge banners and CTA end-card.
 */
export function renderReelFrame(
  ctx: Canvas2DContext,
  reelSec: number,
  reel: ReelDraft,
  project: Project,
  options: {
    width: number;
    height: number;
    aspectRatio: AspectRatio;
    transparentOnly?: boolean;
    mediaAssets?: Record<string, ResolvedMediaAsset>;
  },
): void {
  const mapped = reelTimeToSourceTime(reelSec, reel.segments);
  const { mapped: mappedSegs } = buildReelTimelineMap(reel.segments);
  const activeEntry = mappedSegs[mapped.segmentIndex];
  const prevEntry = mapped.segmentIndex > 0 ? mappedSegs[mapped.segmentIndex - 1] : null;
  const trans = activeEntry?.segment.transitionIn;
  const transDur =
    trans && trans.type !== 'cut' && prevEntry
      ? Math.min(trans.durationSec || 0.35, activeEntry.duration * 0.45, prevEntry.duration * 0.45)
      : 0;

  let drewTransition = false;
  if (
    !options.transparentOnly &&
    trans &&
    trans.type !== 'cut' &&
    prevEntry &&
    transDur > 0.05 &&
    mapped.segmentElapsed < transDur
  ) {
    const outSourceSec = prevEntry.segment.sourceEnd - (transDur - mapped.segmentElapsed);
    drewTransition = renderSegmentTransition(
      ctx,
      options.width,
      options.height,
      trans.type,
      mapped.segmentElapsed / transDur,
      (outCtx) =>
        renderFrame(outCtx, Math.max(prevEntry.segment.sourceStart, outSourceSec), project, {
          width: options.width,
          height: options.height,
          aspectRatio: options.aspectRatio,
          transparentOnly: false,
          mediaAssets: options.mediaAssets,
        }),
      (inCtx) =>
        renderFrame(inCtx, mapped.sourceSec, project, {
          width: options.width,
          height: options.height,
          aspectRatio: options.aspectRatio,
          transparentOnly: false,
          mediaAssets: options.mediaAssets,
        }),
    );
  }

  if (!drewTransition) {
    renderFrame(ctx, mapped.sourceSec, project, {
      width: options.width,
      height: options.height,
      aspectRatio: options.aspectRatio,
      transparentOnly: options.transparentOnly,
      mediaAssets: options.mediaAssets,
    });
  }

  const frameStub = {
    width: options.width,
    height: options.height,
    aspectRatio: options.aspectRatio,
    brand: project.meta.brand,
    words: project.words,
    cuts: project.cuts,
    clipRange: project.clipRange,
    currentTimeSec: mapped.sourceSec,
    mediaAssets: options.mediaAssets ?? {},
  };
  const safe = getSafeMetrics(frameStub);

  // 1. Context Bridge Text Overlay (toggleable via reel.showContextBridge)
  const bridge =
    reel.showContextBridge !== false ? mapped.segment?.contextBridgeOverlay?.trim() : '';
  if (bridge && mapped.segmentElapsed <= 3.6) {
    const inP = easeOutCubic(clamp(mapped.segmentElapsed / 0.35));
    const outP =
      mapped.segmentElapsed > 3.1 ? clamp((3.6 - mapped.segmentElapsed) / 0.5) : 1;
    const alpha = inP * outP;
    if (alpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = alpha;
      const fontPx = Math.round(24 * safe.scale);
      ctx.font = `700 ${fontPx}px "${project.meta.brand.headingFont}", sans-serif`;
      const maxW = safe.contentW * 0.88;
      const lines = wrapWordsToLines(ctx, bridge, maxW - 44 * safe.scale);
      const lineH = fontPx * 1.25;
      const boxW = Math.min(
        maxW,
        Math.max(
          260 * safe.scale,
          Math.max(...lines.map((l) => ctx.measureText(l).width)) + 48 * safe.scale,
        ),
      );
      const boxH = lines.length * lineH + 26 * safe.scale;
      const boxX = (options.width - boxW) / 2;
      const boxY = safe.padY + 64 * safe.scale;

      ctx.fillStyle = 'rgba(17, 17, 19, 0.92)';
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 12 * safe.scale);
      ctx.fill();
      ctx.strokeStyle = `${project.meta.brand.primaryColor}90`;
      ctx.lineWidth = Math.max(1.5, 1.5 * safe.scale);
      ctx.stroke();

      ctx.fillStyle = '#F4F4F5';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const startY = boxY + boxH / 2 - ((lines.length - 1) * lineH) / 2;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], options.width / 2, startY + i * lineH);
      }
      ctx.restore();
    }
  }

  // 2. Full-Sermon CTA banner in the closing 3.5s of the Reel (toggleable via reel.showCta)
  const cta = reel.showCta !== false ? reel.ctaOverlay?.trim() : '';
  const remaining = mapped.totalDuration - reelSec;
  if (cta && remaining <= 3.5 && mapped.totalDuration > 4) {
    const enterP = easeOutCubic(clamp((3.5 - remaining) / 0.4));
    const exitP = remaining < 0.4 ? clamp(remaining / 0.4) : 1;
    const alpha = enterP * exitP;
    if (alpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = alpha;
      const fontPx = Math.round(20 * safe.scale);
      ctx.font = `700 ${fontPx}px "${project.meta.brand.bodyFont}", sans-serif`;
      const pillW = Math.min(
        safe.contentW * 0.9,
        ctx.measureText(cta).width + 48 * safe.scale,
      );
      const pillH = 44 * safe.scale;
      const pillX = (options.width - pillW) / 2;
      const pillY = options.height - safe.padY - pillH - 12 * safe.scale;

      ctx.fillStyle = project.meta.brand.primaryColor;
      drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 999);
      ctx.fill();

      ctx.fillStyle = '#09090B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cta, options.width / 2, pillY + pillH / 2 + 1 * safe.scale);
      ctx.restore();
    }
  }
}

/**
 * Exports a rearranged non-chronological Reel as Vertical MP4 (WebCodecs), WebM, or Transparent Alpha WebM.
 */
export async function exportReelVideo(options: {
  project: Project;
  reel: ReelDraft;
  audioBlob: Blob | null;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  resolution: ExportResolutionPreset;
  fps: number;
  quality?: ExportQuality;
  aspectRatio: AspectRatio;
  customAspectSize?: CustomAspectSize;
  transparentOnly?: boolean;
  h264Codec?: string | null;
  signal?: AbortSignal;
  onProgress: (info: { progress: number; frame: number; totalFrames: number }) => void;
}): Promise<{ blob: Blob; extension: 'mp4' | 'webm' }> {
  const {
    project,
    reel,
    audioBlob,
    mediaAssets,
    resolution,
    fps,
    quality = 'standard',
    aspectRatio,
    customAspectSize,
    transparentOnly = false,
    h264Codec = null,
    signal,
    onProgress,
  } = options;

  await ensureFontsLoaded();
  const dims = resolveExportDimensions(
    resolution,
    aspectRatio,
    customAspectSize ?? project.settings.customAspectSize,
  );
  const { totalDuration } = buildReelTimelineMap(reel.segments);
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));

  const sampleRate = 48000;
  let splicedAudio: { left: Float32Array; right: Float32Array; durationSec: number } = {
    left: new Float32Array(Math.ceil(totalDuration * sampleRate)),
    right: new Float32Array(Math.ceil(totalDuration * sampleRate)),
    durationSec: totalDuration,
  };

  if (audioBlob && reel.segments.length > 0) {
    const minSrc = Math.min(...reel.segments.map((s) => s.sourceStart));
    const maxSrc = Math.max(...reel.segments.map((s) => s.sourceEnd));
    const raw = await decodeAudioRangeForExport(audioBlob, minSrc, maxSrc, sampleRate);
    splicedAudio = spliceOrderedSegmentsFromPcm(
      raw.left,
      raw.right,
      minSrc,
      sampleRate,
      reel.segments,
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d', { alpha: transparentOnly })!;

  if (
    !transparentOnly &&
    h264Codec &&
    typeof VideoEncoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined'
  ) {
    const target = new Mp4Target();
    const muxer = new Mp4Muxer({
      target,
      video: { codec: 'avc', width: dims.width, height: dims.height },
      audio: { codec: 'aac', sampleRate, numberOfChannels: 2 },
      fastStart: 'in-memory',
    });

    let encodeError: Error | null = null;
    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (err) => {
        encodeError = err;
      },
    });
    videoEncoder.configure(
      await resolveH264EncoderConfig(
        h264Codec,
        dims.width,
        dims.height,
        fps,
        videoBitrateFor(dims.width, dims.height, fps, quality),
      ),
    );

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (err) => {
        encodeError = err;
      },
    });
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: 2,
      bitrate: 128_000,
    });

    setSpeakerCutoutExportMode(true);
    try {
      const AUDIO_CHUNK = 1024;
      for (let pos = 0; pos < splicedAudio.left.length; pos += AUDIO_CHUNK) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (encodeError) throw encodeError;
        const count = Math.min(AUDIO_CHUNK, splicedAudio.left.length - pos);
        const planar = new Float32Array(count * 2);
        planar.set(splicedAudio.left.subarray(pos, pos + count), 0);
        planar.set(splicedAudio.right.subarray(pos, pos + count), count);
        const ad = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round((pos / sampleRate) * 1_000_000),
          data: planar,
        });
        audioEncoder.encode(ad);
        ad.close();
        if (audioEncoder.encodeQueueSize > 32) await waitForEncoderQueue(audioEncoder, 16);
      }

      for (let i = 0; i < totalFrames; i++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (encodeError) throw encodeError;
        const reelSec = i / fps;
        const mapped = reelTimeToSourceTime(reelSec, reel.segments);
        for (const asset of Object.values(mediaAssets)) {
          if (asset.kind === 'video') {
            await syncVideoAssetToTime(asset.source as HTMLVideoElement, mapped.sourceSec, true);
          }
        }
        await prepareAutoHumanMasksAtTime(
          mapped.sourceSec,
          project,
          mediaAssets,
          dims.aspect,
          dims.width,
          dims.height,
        );
        const paint = () =>
          renderReelFrame(ctx, reelSec, reel, project, {
            width: dims.width,
            height: dims.height,
            aspectRatio: dims.aspect,
            transparentOnly: false,
            mediaAssets,
          });
        paint();
        // Theme packs that put type behind the preacher need this frame's cutout mask
        if (await flushSpeakerCutouts()) paint();
        const vf = new VideoFrame(canvas, {
          timestamp: Math.round((i * 1_000_000) / fps),
          duration: Math.round(1_000_000 / fps),
        });
        videoEncoder.encode(vf, { keyFrame: i % keyFrameInterval(fps) === 0 });
        vf.close();
        await waitForEncoderQueue(videoEncoder, 12);
        if (i % 10 === 0 || i === totalFrames - 1) {
          onProgress({ progress: (i + 1) / totalFrames, frame: i + 1, totalFrames });
          await yieldToMain();
        }
      }
      await videoEncoder.flush();
      await audioEncoder.flush();
      muxer.finalize();
      return { blob: new Blob([target.buffer], { type: 'video/mp4' }), extension: 'mp4' };
    } finally {
      setSpeakerCutoutExportMode(false);
      if (videoEncoder.state !== 'closed') videoEncoder.close();
      if (audioEncoder.state !== 'closed') audioEncoder.close();
    }
  }

  // Real-time MediaRecorder WebM (supports both normal opaque & true RGBA alpha WebM)
  const stream = canvas.captureStream(fps);
  let audioCtx: AudioContext | null = null;
  let audioSrc: AudioBufferSourceNode | null = null;

  if (splicedAudio.left.length > 0 && typeof AudioContext !== 'undefined') {
    audioCtx = new AudioContext({ sampleRate });
    const buf = audioCtx.createBuffer(2, splicedAudio.left.length, sampleRate);
    buf.getChannelData(0).set(splicedAudio.left);
    buf.getChannelData(1).set(splicedAudio.right);
    audioSrc = audioCtx.createBufferSource();
    audioSrc.buffer = buf;
    const dest = audioCtx.createMediaStreamDestination();
    audioSrc.connect(dest);
    for (const tr of dest.stream.getAudioTracks()) stream.addTrack(tr);
  }

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  return await new Promise((resolve, reject) => {
    let rafId = 0;
    const cleanupAudio = () => {
      try {
        audioSrc?.stop();
      } catch {
        // Ignore
      }
      void audioCtx?.close();
    };
    signal?.addEventListener(
      'abort',
      () => {
        cancelAnimationFrame(rafId);
        cleanupAudio();
        if (recorder.state !== 'inactive') recorder.stop();
        reject(new DOMException('Cancelled', 'AbortError'));
      },
      { once: true },
    );
    recorder.onstop = () => {
      cleanupAudio();
      resolve({ blob: new Blob(chunks, { type: 'video/webm' }), extension: 'webm' });
    };

    renderReelFrame(ctx, 0, reel, project, {
      width: dims.width,
      height: dims.height,
      aspectRatio: dims.aspect,
      transparentOnly,
      mediaAssets,
    });
    recorder.start(250);
    if (audioSrc && audioCtx) {
      void audioCtx.resume();
      audioSrc.start();
    }
    const t0 = performance.now();
    const tick = () => {
      if (signal?.aborted) return;
      const elapsed = (performance.now() - t0) / 1000;
      renderReelFrame(ctx, Math.min(totalDuration, elapsed), reel, project, {
        width: dims.width,
        height: dims.height,
        aspectRatio: dims.aspect,
        transparentOnly,
        mediaAssets,
      });
      onProgress({
        progress: Math.min(1, elapsed / Math.max(0.1, totalDuration)),
        frame: Math.min(totalFrames, Math.floor(elapsed * fps)),
        totalFrames,
      });
      if (elapsed >= totalDuration) {
        recorder.stop();
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
  });
}
