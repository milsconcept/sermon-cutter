import { Muxer } from 'mp4-muxer';
import type { Project } from '../types/project';
import { waitForEncoderQueue, yieldToMain } from '../lib/audioEngine';
import { BlobStreamCollector } from './blobStreamTarget';
import { createEditedAudioSource } from './editedAudio';
import type { ExportProgressInfo } from './progress';
import { clampOutputSpeed } from './timeStretch';

export type AudioExportFormat = 'mp3' | 'm4a' | 'wav';

export interface AudioQualityOption {
  id: string;
  label: string;
}

/** Quality choices per format: bitrates (kbps) for MP3/M4A, bit depth for WAV. */
export const AUDIO_EXPORT_FORMATS: Array<{
  id: AudioExportFormat;
  label: string;
  qualities: AudioQualityOption[];
  defaultQuality: string;
}> = [
  {
    id: 'mp3',
    label: 'MP3',
    qualities: [
      { id: '128', label: '128 kbps · smallest' },
      { id: '192', label: '192 kbps · good' },
      { id: '256', label: '256 kbps · high' },
      { id: '320', label: '320 kbps · best' },
    ],
    defaultQuality: '192',
  },
  {
    id: 'm4a',
    label: 'M4A (AAC)',
    qualities: [
      { id: '128', label: '128 kbps · smallest' },
      { id: '192', label: '192 kbps · good' },
      { id: '256', label: '256 kbps · best' },
    ],
    defaultQuality: '192',
  },
  {
    id: 'wav',
    label: 'WAV (uncompressed)',
    qualities: [
      { id: '16', label: '16-bit · CD quality' },
      { id: '24', label: '24-bit · studio' },
    ],
    defaultQuality: '16',
  },
];

/** Rough file size in bytes, for the label next to the button. */
export function estimateAudioExportBytes(format: AudioExportFormat, quality: string, seconds: number): number {
  if (format === 'wav') return seconds * 48000 * 2 * (Number(quality) === 24 ? 3 : 2);
  return (seconds * Number(quality) * 1000) / 8;
}

export interface AudioExportOptions {
  project: Project;
  audioBlob: Blob | null;
  format: AudioExportFormat;
  quality: string;
  /** Overall speed (1 = normal). Defaults to the project's output speed. */
  speed?: number;
  signal?: AbortSignal;
  onProgress: (info: ExportProgressInfo) => void;
}

export interface AudioExportResult {
  blob: Blob;
  extension: string;
  mime: string;
}

const SAMPLE_RATE = 48000;
const WINDOW = 20 * SAMPLE_RATE;

/** Something that takes stereo PCM in order and builds a file. */
interface AudioFileWriter {
  write: (left: Float32Array, right: Float32Array) => Promise<void>;
  finish: () => Promise<AudioExportResult>;
}

function createWavWriter(totalSamples: number, bits: 16 | 24): AudioFileWriter {
  const bytesPerSample = bits / 8;
  const dataBytes = totalSamples * 2 * bytesPerSample;
  const header = new DataView(new ArrayBuffer(44));
  const tag = (off: number, s: string) => {
    for (let i = 0; i < 4; i++) header.setUint8(off + i, s.charCodeAt(i));
  };
  tag(0, 'RIFF');
  header.setUint32(4, 36 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 2, true);
  header.setUint32(24, SAMPLE_RATE, true);
  header.setUint32(28, SAMPLE_RATE * 2 * bytesPerSample, true);
  header.setUint16(32, 2 * bytesPerSample, true);
  header.setUint16(34, bits, true);
  tag(36, 'data');
  header.setUint32(40, dataBytes, true);
  const parts: BlobPart[] = [header.buffer];

  return {
    write: async (left, right) => {
      const n = left.length;
      const buf = new Uint8Array(n * 2 * bytesPerSample);
      const dv = new DataView(buf.buffer);
      let o = 0;
      for (let i = 0; i < n; i++) {
        for (const v of [left[i], right[i]]) {
          const s = Math.max(-1, Math.min(1, v));
          if (bits === 16) {
            dv.setInt16(o, Math.round(s * 32767), true);
            o += 2;
          } else {
            const x = Math.round(s * 8388607);
            dv.setUint8(o, x & 0xff);
            dv.setUint8(o + 1, (x >> 8) & 0xff);
            dv.setUint8(o + 2, (x >> 16) & 0xff);
            o += 3;
          }
        }
      }
      parts.push(buf);
    },
    finish: async () => ({ blob: new Blob(parts, { type: 'audio/wav' }), extension: 'wav', mime: 'audio/wav' }),
  };
}

function createM4aWriter(kbps: number): AudioFileWriter {
  const output = new BlobStreamCollector();
  const muxer = new Muxer({
    target: output.target,
    audio: { codec: 'aac', sampleRate: SAMPLE_RATE, numberOfChannels: 2 },
    fastStart: false,
  });
  let encodeError: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => {
      encodeError = err;
    },
  });
  encoder.configure({ codec: 'mp4a.40.2', sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: kbps * 1000 });
  let written = 0;
  const CHUNK = 1024;

  return {
    write: async (left, right) => {
      for (let pos = 0; pos < left.length; pos += CHUNK) {
        if (encodeError) throw encodeError;
        const count = Math.min(CHUNK, left.length - pos);
        const planar = new Float32Array(count * 2);
        planar.set(left.subarray(pos, pos + count), 0);
        planar.set(right.subarray(pos, pos + count), count);
        const data = new AudioData({
          format: 'f32-planar',
          sampleRate: SAMPLE_RATE,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round((written / SAMPLE_RATE) * 1_000_000),
          data: planar,
        });
        encoder.encode(data);
        data.close();
        written += count;
        if (encoder.encodeQueueSize > 32) await waitForEncoderQueue(encoder, 16);
      }
    },
    finish: async () => {
      await encoder.flush();
      if (encodeError) throw encodeError;
      encoder.close();
      muxer.finalize();
      return { blob: await output.toBlob('audio/mp4'), extension: 'm4a', mime: 'audio/mp4' };
    },
  };
}

/**
 * Exports only the sound of the edit: what's between In and Out, cuts removed, every audio track
 * mixed with its volume, fades and audio effects, at the chosen speed.
 */
export async function exportProjectAudio(options: AudioExportOptions): Promise<AudioExportResult> {
  const { project, audioBlob, format, quality, signal, onProgress } = options;
  const speed = clampOutputSpeed(options.speed ?? project.settings.outputSpeed ?? 1);
  onProgress({ stage: 'preparing', progress: 0, frame: 0, totalFrames: 0 });

  const source = await createEditedAudioSource(project, audioBlob, SAMPLE_RATE, speed);
  const total = source.totalSamples;

  let writer: AudioFileWriter;
  if (format === 'wav') {
    writer = createWavWriter(total, quality === '24' ? 24 : 16);
  } else if (format === 'm4a') {
    writer = createM4aWriter(Number(quality) || 192);
  } else {
    const { createMp3Writer } = await import('./mp3Writer');
    writer = createMp3Writer(SAMPLE_RATE, Number(quality) || 192);
  }

  onProgress({ stage: 'audio', progress: 0, frame: 0, totalFrames: 0 });
  for (let first = 0; first < total; first += WINDOW) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    const count = Math.min(WINDOW, total - first);
    const pcm = await source.next(count);
    await writer.write(pcm.left, pcm.right);
    onProgress({ stage: 'audio', progress: (first + count) / total, frame: 0, totalFrames: 0 });
    await yieldToMain();
  }
  onProgress({ stage: 'finishing', progress: 1, frame: 0, totalFrames: 0 });
  return writer.finish();
}

export type { AudioFileWriter };
