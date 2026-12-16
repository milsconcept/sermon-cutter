import type { AspectRatio, CustomAspectSize, Project } from '../types/project';
import { decodeAudioRangeForExport } from '../lib/audioEngine';
import { editedToSourceTime, getEditedDuration } from '../lib/timeMap';
import { ensureFontsLoaded } from '../render/fontLoader';
import { renderFrame } from '../render/renderFrame';
import type { ResolvedMediaAsset } from '../render/types';
import { spliceAudioWithCrossfades } from './audioSplicer';
import { resolveExportDimensions, type ExportResolutionPreset } from './mp4Exporter';
import { videoBitrateFor, type ExportQuality } from './exportSettings';

/**
 * Fallback real-time WebM exporter for browsers lacking WebCodecs H.264/AAC encoding.
 */
export async function exportFallbackWebm(options: {
  project: Project;
  audioBlob: Blob | null;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  resolution: ExportResolutionPreset;
  fps: number;
  quality?: ExportQuality;
  aspectRatio: AspectRatio;
  customAspectSize?: CustomAspectSize;
  signal?: AbortSignal;
  onProgress: (info: { progress: number; frame: number; totalFrames: number; etaSec: number }) => void;
}): Promise<Blob> {
  const {
    project,
    audioBlob,
    mediaAssets,
    fps,
    quality = 'standard',
    resolution,
    aspectRatio,
    customAspectSize,
    signal,
    onProgress,
  } = options;

  await ensureFontsLoaded();
  const dims = resolveExportDimensions(
    resolution,
    aspectRatio,
    customAspectSize ?? project.settings.customAspectSize,
  );
  const editedDuration = Math.max(0.5, getEditedDuration(project.cuts, project.clipRange));
  const totalFrames = Math.max(1, Math.ceil(editedDuration * fps));

  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d')!;

  const stream = canvas.captureStream(fps);
  let audioCtx: AudioContext | null = null;
  let sourceNode: AudioBufferSourceNode | null = null;

  if (audioBlob) {
    const sampleRate = 48000;
    const raw = await decodeAudioRangeForExport(
      audioBlob,
      project.clipRange.start,
      project.clipRange.end,
      sampleRate,
    );
    const spliced = spliceAudioWithCrossfades(
      raw.left,
      raw.right,
      sampleRate,
      project.cuts,
      project.clipRange,
    );

    if (spliced.left.length > 0) {
      audioCtx = new AudioContext({ sampleRate });
      const buf = audioCtx.createBuffer(2, spliced.left.length, sampleRate);
      buf.copyToChannel(new Float32Array(spliced.left), 0);
      buf.copyToChannel(new Float32Array(spliced.right), 1);
      const dest = audioCtx.createMediaStreamDestination();
      sourceNode = audioCtx.createBufferSource();
      sourceNode.buffer = buf;
      sourceNode.connect(dest);
      for (const track of dest.stream.getAudioTracks()) {
        stream.addTrack(track);
      }
    }
  }

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : 'video/webm';

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: videoBitrateFor(dims.width, dims.height, fps, quality),
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  return await new Promise<Blob>((resolve, reject) => {
    let rafId = 0;
    const stopAll = () => {
      if (rafId) cancelAnimationFrame(rafId);
      try {
        sourceNode?.stop();
      } catch {
        // Ignore
      }
      void audioCtx?.close().catch(() => undefined);
    };

    signal?.addEventListener(
      'abort',
      () => {
        stopAll();
        if (recorder.state !== 'inactive') recorder.stop();
        reject(new DOMException('Export cancelled', 'AbortError'));
      },
      { once: true },
    );

    recorder.onstop = () => {
      stopAll();
      resolve(new Blob(chunks, { type: mimeType }));
    };
    recorder.onerror = () => {
      stopAll();
      reject(new Error('MediaRecorder export error'));
    };

    recorder.start(250);
    sourceNode?.start();
    const startMs = performance.now();

    const step = () => {
      if (signal?.aborted) return;
      const elapsedSec = (performance.now() - startMs) / 1000;
      const sourceSec = editedToSourceTime(
        Math.min(editedDuration, elapsedSec),
        project.cuts,
        project.clipRange,
      );

      renderFrame(ctx, sourceSec, project, {
        width: dims.width,
        height: dims.height,
        aspectRatio: dims.aspect,
        mediaAssets,
      });

      const curFrame = Math.min(totalFrames, Math.floor(elapsedSec * fps));
      onProgress({
        progress: Math.min(1, elapsedSec / editedDuration),
        frame: curFrame,
        totalFrames,
        etaSec: Math.max(0, editedDuration - elapsedSec),
      });

      if (elapsedSec >= editedDuration) {
        recorder.stop();
      } else {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
  });
}
