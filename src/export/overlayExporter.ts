import { ArrayBufferTarget as Mp4Target, Muxer as Mp4Muxer } from 'mp4-muxer';
import { ArrayBufferTarget as WebmTarget, Muxer as WebmMuxer } from 'webm-muxer';
import type { AspectRatio, CustomAspectSize, Project, TrackType } from '../types/project';
import { decodeAudioRangeForExport, waitForEncoderQueue, yieldToMain } from '../lib/audioEngine';
import { editedToSourceTime, getEditedDuration } from '../lib/timeMap';
import { ensureFontsLoaded } from '../render/fontLoader';
import { renderFrame } from '../render/renderFrame';
import type { ResolvedMediaAsset } from '../render/types';
import { spliceAudioWithCrossfades } from './audioSplicer';
import { resolveExportDimensions, type ExportResolutionPreset } from './mp4Exporter';
import {
  keyFrameInterval,
  resolveH264EncoderConfig,
  videoBitrateFor,
  type ExportQuality,
} from './exportSettings';

export type TransparencyExportFormat =
  | 'alpha-webm'
  | 'chroma-green-mp4'
  | 'chroma-green-webm';

function pickSupportedWebmMime(withAudio: boolean): string {
  const candidates = withAudio
    ? [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm',
      ]
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const m of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
      return m;
    }
  }
  return 'video/webm';
}

/**
 * Exports a single overlay track OR the entire edited composite asset ('all') with a transparent background
 * (WebM Alpha preserving RGBA pixels, or fast #00FF00 Chroma Key MP4/WebM), with optional edited sermon audio.
 */
export async function exportOverlayTrackOnly(options: {
  project: Project;
  track: TrackType | 'all';
  mediaAssets: Record<string, ResolvedMediaAsset>;
  resolution: ExportResolutionPreset;
  fps: number;
  quality?: ExportQuality;
  aspectRatio: AspectRatio;
  customAspectSize?: CustomAspectSize;
  vp9AlphaSupported: boolean;
  transparencyFormat?: TransparencyExportFormat;
  includeBroll?: boolean;
  includeAudio?: boolean;
  audioBlob?: Blob | null;
  h264Codec?: string | null;
  signal?: AbortSignal;
  onProgress: (info: { progress: number; frame: number; totalFrames: number }) => void;
}): Promise<{ blob: Blob; extension: 'webm' | 'mp4'; usedChromaKey: boolean }> {
  const {
    project,
    track,
    mediaAssets,
    resolution,
    fps,
    quality = 'standard',
    aspectRatio,
    customAspectSize,
    vp9AlphaSupported,
    transparencyFormat = 'alpha-webm',
    includeBroll = false,
    includeAudio = false,
    audioBlob = null,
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
  const editedDuration = Math.max(0.5, getEditedDuration(project.cuts, project.clipRange));
  const totalFrames = Math.max(1, Math.ceil(editedDuration * fps));

  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d', { alpha: true })!;

  // Decode & splice edited audio if requested
  const sampleRate = 48000;
  let audioL: Float32Array | null = null;
  let audioR: Float32Array | null = null;
  if (includeAudio && audioBlob) {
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
    audioL = spliced.left;
    audioR = spliced.right;
  }

  // Fast Hardware WebCodecs MP4 on #00FF00 Chroma Key
  if (
    transparencyFormat === 'chroma-green-mp4' &&
    h264Codec &&
    typeof VideoEncoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined'
  ) {
    const target = new Mp4Target();
    const muxer = new Mp4Muxer({
      target,
      video: { codec: 'avc', width: dims.width, height: dims.height },
      ...(audioL && audioR
        ? { audio: { codec: 'aac', sampleRate, numberOfChannels: 2 } }
        : {}),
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

    let audioEncoder: AudioEncoder | null = null;
    if (audioL && audioR) {
      audioEncoder = new AudioEncoder({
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
    }

    try {
      if (audioEncoder && audioL && audioR) {
        const AUDIO_CHUNK = 1024;
        for (let pos = 0; pos < audioL.length; pos += AUDIO_CHUNK) {
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          if (encodeError) throw encodeError;
          const count = Math.min(AUDIO_CHUNK, audioL.length - pos);
          const planar = new Float32Array(count * 2);
          planar.set(audioL.subarray(pos, pos + count), 0);
          planar.set(audioR.subarray(pos, pos + count), count);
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
      }

      for (let i = 0; i < totalFrames; i++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (encodeError) throw encodeError;

        const sourceSec = editedToSourceTime(i / fps, project.cuts, project.clipRange);
        renderFrame(ctx, sourceSec, project, {
          width: dims.width,
          height: dims.height,
          aspectRatio: dims.aspect,
          transparentOnly: true,
          includeBrollInTransparent: includeBroll,
          trackFilter: track,
          mediaAssets,
        });

        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#00FF00';
        ctx.fillRect(0, 0, dims.width, dims.height);
        ctx.restore();

        const vf = new VideoFrame(canvas, {
          timestamp: Math.round((i * 1_000_000) / fps),
          duration: Math.round(1_000_000 / fps),
        });
        videoEncoder.encode(vf, { keyFrame: i % keyFrameInterval(fps) === 0 });
        vf.close();

        while (videoEncoder.encodeQueueSize > 6) {
          await new Promise((r) => setTimeout(r, 8));
        }
        if (i % 10 === 0 || i === totalFrames - 1) {
          onProgress({ progress: (i + 1) / totalFrames, frame: i + 1, totalFrames });
          await yieldToMain();
        }
      }

      await videoEncoder.flush();
      if (audioEncoder) await audioEncoder.flush();
      muxer.finalize();
      return {
        blob: new Blob([target.buffer], { type: 'video/mp4' }),
        extension: 'mp4',
        usedChromaKey: true,
      };
    } finally {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    }
  }

  // Fast WebCodecs VP9 Alpha WebM when browser supports alpha: 'keep'
  if (
    transparencyFormat === 'alpha-webm' &&
    vp9AlphaSupported &&
    typeof VideoEncoder !== 'undefined'
  ) {
    let opusOk = false;
    if (audioL && audioR && typeof AudioEncoder !== 'undefined') {
      try {
        const opSup = await AudioEncoder.isConfigSupported({
          codec: 'opus',
          sampleRate,
          numberOfChannels: 2,
          bitrate: 128_000,
        });
        opusOk = Boolean(opSup.supported);
      } catch {
        opusOk = false;
      }
    }

    const target = new WebmTarget();
    const muxer = new WebmMuxer({
      target,
      video: {
        codec: 'V_VP9',
        width: dims.width,
        height: dims.height,
        alpha: true,
      },
      ...(opusOk
        ? { audio: { codec: 'A_OPUS', sampleRate, numberOfChannels: 2 } }
        : {}),
    });

    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (err) => {
        throw err;
      },
    });

    encoder.configure({
      codec: 'vp09.00.10.08',
      width: dims.width,
      height: dims.height,
      bitrate: videoBitrateFor(dims.width, dims.height, fps, quality),
      framerate: fps,
      alpha: 'keep',
    } as VideoEncoderConfig);

    let audioEncoder: AudioEncoder | null = null;
    if (opusOk && audioL && audioR) {
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (err) => {
          throw err;
        },
      });
      audioEncoder.configure({
        codec: 'opus',
        sampleRate,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
    }

    try {
      if (audioEncoder && audioL && audioR) {
        const AUDIO_CHUNK = 960;
        for (let pos = 0; pos < audioL.length; pos += AUDIO_CHUNK) {
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          const count = Math.min(AUDIO_CHUNK, audioL.length - pos);
          const planar = new Float32Array(count * 2);
          planar.set(audioL.subarray(pos, pos + count), 0);
          planar.set(audioR.subarray(pos, pos + count), count);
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
      }

      for (let i = 0; i < totalFrames; i++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        const sourceSec = editedToSourceTime(i / fps, project.cuts, project.clipRange);
        renderFrame(ctx, sourceSec, project, {
          width: dims.width,
          height: dims.height,
          aspectRatio: dims.aspect,
          transparentOnly: true,
          includeBrollInTransparent: includeBroll,
          trackFilter: track,
          mediaAssets,
        });

        const vf = new VideoFrame(canvas, {
          timestamp: Math.round((i * 1_000_000) / fps),
          alpha: 'keep',
        } as VideoFrameInit);
        encoder.encode(vf, { keyFrame: i % keyFrameInterval(fps) === 0 });
        vf.close();

        while (encoder.encodeQueueSize > 6) {
          await new Promise((r) => setTimeout(r, 8));
        }
        if (i % 10 === 0 || i === totalFrames - 1) {
          onProgress({ progress: (i + 1) / totalFrames, frame: i + 1, totalFrames });
          await yieldToMain();
        }
      }
      await encoder.flush();
      if (audioEncoder) await audioEncoder.flush();
      muxer.finalize();
      return {
        blob: new Blob([target.buffer], { type: 'video/webm' }),
        extension: 'webm',
        usedChromaKey: false,
      };
    } finally {
      if (encoder.state !== 'closed') encoder.close();
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    }
  }

  // Real-time MediaRecorder WebM capture:
  // Preserves true transparent alpha (yuva420p) when transparencyFormat === 'alpha-webm' (NO green screen fill!),
  // OR paints #00FF00 behind overlays when transparencyFormat === 'chroma-green-webm'.
  const useChroma = transparencyFormat !== 'alpha-webm';
  const canvasStream = canvas.captureStream(fps);

  let exportAudioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

  if (audioL && audioR && typeof AudioContext !== 'undefined') {
    exportAudioCtx = new AudioContext({ sampleRate });
    const buf = exportAudioCtx.createBuffer(2, audioL.length, sampleRate);
    buf.getChannelData(0).set(audioL);
    buf.getChannelData(1).set(audioR);
    audioSource = exportAudioCtx.createBufferSource();
    audioSource.buffer = buf;
    const dest = exportAudioCtx.createMediaStreamDestination();
    audioSource.connect(dest);
    combinedTracks.push(...dest.stream.getAudioTracks());
  }

  const stream = new MediaStream(combinedTracks);
  const mimeType = pickSupportedWebmMime(Boolean(audioSource));
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 6_000_000,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  return await new Promise((resolve, reject) => {
    let rafId = 0;
    const stopAudio = () => {
      try {
        audioSource?.stop();
      } catch {
        // Ignore already stopped
      }
      void exportAudioCtx?.close();
    };

    signal?.addEventListener(
      'abort',
      () => {
        cancelAnimationFrame(rafId);
        stopAudio();
        if (recorder.state !== 'inactive') recorder.stop();
        reject(new DOMException('Cancelled', 'AbortError'));
      },
      { once: true },
    );

    recorder.onstop = () => {
      stopAudio();
      resolve({
        blob: new Blob(chunks, { type: 'video/webm' }),
        extension: 'webm',
        usedChromaKey: useChroma,
      });
    };

    // Draw initial transparent frame before starting recorder so pixel format locks cleanly
    const initSource = editedToSourceTime(0, project.cuts, project.clipRange);
    renderFrame(ctx, initSource, project, {
      width: dims.width,
      height: dims.height,
      aspectRatio: dims.aspect,
      transparentOnly: true,
      includeBrollInTransparent: includeBroll,
      trackFilter: track,
      mediaAssets,
    });
    if (useChroma) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#00FF00';
      ctx.fillRect(0, 0, dims.width, dims.height);
      ctx.restore();
    }

    recorder.start(250);
    if (audioSource && exportAudioCtx) {
      void exportAudioCtx.resume();
      audioSource.start();
    }
    const t0 = performance.now();
    const tick = () => {
      if (signal?.aborted) return;
      const elapsed = (performance.now() - t0) / 1000;
      const sourceSec = editedToSourceTime(
        Math.min(editedDuration, elapsed),
        project.cuts,
        project.clipRange,
      );

      renderFrame(ctx, sourceSec, project, {
        width: dims.width,
        height: dims.height,
        aspectRatio: dims.aspect,
        transparentOnly: true,
        includeBrollInTransparent: includeBroll,
        trackFilter: track,
        mediaAssets,
      });

      if (useChroma) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#00FF00';
        ctx.fillRect(0, 0, dims.width, dims.height);
        ctx.restore();
      }

      onProgress({
        progress: Math.min(1, elapsed / editedDuration),
        frame: Math.min(totalFrames, Math.floor(elapsed * fps)),
        totalFrames,
      });

      if (elapsed >= editedDuration) {
        recorder.stop();
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
  });
}
