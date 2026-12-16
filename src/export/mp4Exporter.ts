import { Muxer } from 'mp4-muxer';
import { BlobStreamCollector } from './blobStreamTarget';
import type { AspectRatio, CustomAspectSize, Project } from '../types/project';
import { resolveAspectDimensions } from '../lib/aspect';
import { waitForEncoderQueue, yieldToMain } from '../lib/audioEngine';
import { editedToSourceTime } from '../lib/timeMap';
import { outputSecToSourceClip } from '../lib/videoTimeline';
import { ensureFontsLoaded } from '../render/fontLoader';
import {
  syncBackgroundVideoAssetsToTime,
  syncMultiTrackVideoAssetsToTime,
  syncVideoAssetToTime,
} from '../render/mediaCache';
import { renderFrame } from '../render/renderFrame';
import { prepareAutoHumanMasksAtTime } from '../vision/exportMaskPrep';
import { flushSpeakerCutouts, setSpeakerCutoutExportMode } from '../render/speakerCutout';
import { renderSegmentTransition } from '../render/transitions';
import type { ResolvedMediaAsset } from '../render/types';
import { createEditedAudioSource, planEditedTimeline } from './editedAudio';
import { clampOutputSpeed } from './timeStretch';
import type { ExportProgressInfo } from './progress';
import {
  audioBitrateFor,
  evenDimension,
  keyFrameInterval,
  resolveH264EncoderConfig,
  shortEdgeForPreset,
  videoBitrateFor,
  type ExportQuality,
  type ExportResolutionPreset,
} from './exportSettings';

export type { ExportResolutionPreset } from './exportSettings';

export interface Mp4ExportOptions {
  project: Project;
  audioBlob: Blob | null;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  resolution: ExportResolutionPreset;
  fps: number;
  quality?: ExportQuality;
  h264Codec: string;
  aspectRatio: AspectRatio;
  customAspectSize?: CustomAspectSize;
  /** Overall speed (1 = normal). Defaults to the project's output speed. */
  speed?: number;
  signal?: AbortSignal;
  onProgress: (info: ExportProgressInfo) => void;
}

export function resolveExportDimensions(
  preset: ExportResolutionPreset,
  aspectRatio: AspectRatio,
  customAspectSize?: CustomAspectSize | null,
): { width: number; height: number; aspect: AspectRatio } {
  if (preset === 'vertical') {
    return { width: 1080, height: 1920, aspect: '9:16' };
  }
  const resolved = resolveAspectDimensions(aspectRatio, customAspectSize, shortEdgeForPreset(preset));
  return { width: evenDimension(resolved.w), height: evenDimension(resolved.h), aspect: aspectRatio };
}

/**
 * Faster-than-real-time WebCodecs MP4 (H.264 + AAC) exporter using the exact shared renderFrame() function.
 */
export async function exportProjectMp4(options: Mp4ExportOptions): Promise<Blob> {
  const {
    project,
    audioBlob,
    mediaAssets,
    resolution,
    fps,
    quality = 'standard',
    h264Codec,
    aspectRatio,
    customAspectSize,
    signal,
    onProgress,
  } = options;
  const speed = clampOutputSpeed(options.speed ?? project.settings.outputSpeed ?? 1);

  await ensureFontsLoaded();

  const dims = resolveExportDimensions(
    resolution,
    aspectRatio,
    customAspectSize ?? project.settings.customAspectSize,
  );
  // Check the encoder can do this size/rate before any slow audio work
  const videoConfig = await resolveH264EncoderConfig(
    h264Codec,
    dims.width,
    dims.height,
    fps,
    videoBitrateFor(dims.width, dims.height, fps, quality),
  );
  const plan = planEditedTimeline(project);
  const { multiTrack, customSeq, srcClips, keptSegments, toTimelineSec, editedDuration } = plan;
  // At 1.25x speed, 60 s of edit becomes 48 s of file
  const outputDuration = editedDuration / speed;
  const totalFrames = Math.max(1, Math.ceil(outputDuration * fps));
  onProgress({ stage: 'preparing', progress: 0, frame: 0, totalFrames });

  const sampleRate = 48000;
  // Audio is produced 30 s at a time while encoding, so a long sermon never sits in memory whole
  const audio = await createEditedAudioSource(project, audioBlob, sampleRate, speed, plan);

  // Stream the file out in pieces (metadata at the end) instead of building it in one buffer:
  // a 30-minute 1080p export is ~1.6 GB, more than the page can hold.
  const output = new BlobStreamCollector();
  const muxer = new Muxer({
    target: output.target,
    video: {
      codec: 'avc',
      width: dims.width,
      height: dims.height,
    },
    audio: {
      codec: 'aac',
      sampleRate,
      numberOfChannels: 2,
    },
    fastStart: false,
  });

  let encodeError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeError = err;
    },
  });

  videoEncoder.configure(videoConfig);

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
    bitrate: audioBitrateFor(quality),
  });

  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d')!;

  const startWall = performance.now();
  setSpeakerCutoutExportMode(true);

  try {
    // 1. Encode the audio in 1024-sample AAC frames
    const AUDIO_CHUNK = 1024;
    const encodePcm = async (L: Float32Array, R: Float32Array, firstSample: number) => {
      for (let pos = 0; pos < L.length; pos += AUDIO_CHUNK) {
        if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
        if (encodeError) throw encodeError;

        const count = Math.min(AUDIO_CHUNK, L.length - pos);
        const planar = new Float32Array(count * 2);
        planar.set(L.subarray(pos, pos + count), 0);
        planar.set(R.subarray(pos, pos + count), count);

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round(((firstSample + pos) / sampleRate) * 1_000_000),
          data: planar,
        });
        audioEncoder.encode(audioData);
        audioData.close();

        if (audioEncoder.encodeQueueSize > 32) await waitForEncoderQueue(audioEncoder, 16);
      }
    };

    onProgress({ stage: 'audio', progress: 0, frame: 0, totalFrames });
    const WINDOW_SAMPLES = 30 * sampleRate;
    for (let first = 0; first < audio.totalSamples; first += WINDOW_SAMPLES) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const count = Math.min(WINDOW_SAMPLES, audio.totalSamples - first);
      const pcm = await audio.next(count);
      await encodePcm(pcm.left, pcm.right, first);
      onProgress({ stage: 'audio', progress: (first + count) / audio.totalSamples, frame: 0, totalFrames });
      await yieldToMain();
    }

    // 2. Render & encode every video frame deterministically
    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (encodeError) throw encodeError;

      // Which moment of the edit this output frame shows (later moments when sped up)
      const editedSec = Math.min(editedDuration, (frameIdx / fps) * speed);
      // Each branch syncs media, then sets `paint`; it runs again once speaker cutouts are ready.
      let paint: () => void = () => {};
      if (multiTrack) {
        const timelineSec = keptSegments.length > 0 ? toTimelineSec(editedSec) : editedSec;
        await syncMultiTrackVideoAssetsToTime(timelineSec, project, mediaAssets);
        await prepareAutoHumanMasksAtTime(
          timelineSec,
          project,
          mediaAssets,
          dims.aspect,
          dims.width,
          dims.height,
        );
        paint = () =>
          renderFrame(ctx, timelineSec, project, {
            width: dims.width,
            height: dims.height,
            aspectRatio: dims.aspect,
            mediaAssets,
          });
      } else if (customSeq) {
        const seq = outputSecToSourceClip(editedSec, srcClips);
        const bgRefs = await syncBackgroundVideoAssetsToTime(seq.sourceSec, project, mediaAssets);
        for (const [ref, asset] of Object.entries(mediaAssets)) {
          if (asset.kind === 'video' && !bgRefs.has(ref)) {
            await syncVideoAssetToTime(asset.source as HTMLVideoElement, seq.sourceSec, true);
          }
        }
        paint = () => {
          const drewTrans =
            seq.transition && seq.prevEntry
              ? renderSegmentTransition(
                  ctx,
                  dims.width,
                  dims.height,
                  seq.transition.type,
                  seq.transitionProgress,
                  (outCtx) =>
                    renderFrame(
                      outCtx,
                      Math.max(
                        seq.prevEntry!.clip.start,
                        seq.prevEntry!.clip.end - (seq.transition!.durationSec - seq.clipElapsed),
                      ),
                      project,
                      { width: dims.width, height: dims.height, aspectRatio: dims.aspect, mediaAssets },
                    ),
                  (inCtx) =>
                    renderFrame(inCtx, seq.sourceSec, project, {
                      width: dims.width,
                      height: dims.height,
                      aspectRatio: dims.aspect,
                      mediaAssets,
                    }),
                )
              : false;
          if (!drewTrans) {
            renderFrame(ctx, seq.sourceSec, project, {
              width: dims.width,
              height: dims.height,
              aspectRatio: dims.aspect,
              mediaAssets,
            });
          }
        };
      } else {
        const sourceSec = editedToSourceTime(editedSec, project.cuts, project.clipRange);

        const bgRefs = await syncBackgroundVideoAssetsToTime(sourceSec, project, mediaAssets);
        for (const [ref, asset] of Object.entries(mediaAssets)) {
          if (asset.kind === 'video' && !bgRefs.has(ref)) {
            await syncVideoAssetToTime(asset.source as HTMLVideoElement, sourceSec, true);
          }
        }

        paint = () =>
          renderFrame(ctx, sourceSec, project, {
            width: dims.width,
            height: dims.height,
            aspectRatio: dims.aspect,
            mediaAssets,
          });
      }
      paint();
      if (await flushSpeakerCutouts()) paint();

      const timestampUs = Math.round((frameIdx * 1_000_000) / fps);
      const durationUs = Math.round(1_000_000 / fps);
      const vf = new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
      videoEncoder.encode(vf, { keyFrame: frameIdx % keyFrameInterval(fps) === 0 });
      vf.close();

      await waitForEncoderQueue(videoEncoder, 12);

      if (frameIdx % 10 === 0 || frameIdx === totalFrames - 1) {
        const elapsedSec = (performance.now() - startWall) / 1000;
        const rate = (frameIdx + 1) / Math.max(0.05, elapsedSec);
        const etaSec = Math.max(0, (totalFrames - frameIdx - 1) / Math.max(0.1, rate));
        onProgress({
          stage: 'frames',
          progress: (frameIdx + 1) / totalFrames,
          frame: frameIdx + 1,
          totalFrames,
          etaSec,
        });
        await yieldToMain();
      }
    }

    onProgress({ stage: 'finishing', progress: 1, frame: totalFrames, totalFrames });
    await videoEncoder.flush();
    await audioEncoder.flush();
    muxer.finalize();

    return await output.toBlob('video/mp4');
  } finally {
    setSpeakerCutoutExportMode(false);
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // Ignore cleanup error
    }
    try {
      if (audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {
      // Ignore cleanup error
    }
  }
}
