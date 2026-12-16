import { Mp3Encoder } from '@breezystack/lamejs';
import type { AudioFileWriter } from './audioExporter';

/** LAME works in 1152-sample MP3 frames; feed it whole multiples. */
const BLOCK = 1152 * 8;

function toInt16(src: Float32Array, from: number, to: number): Int16Array {
  const out = new Int16Array(to - from);
  for (let i = from; i < to; i++) {
    const s = Math.max(-1, Math.min(1, src[i]));
    out[i - from] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** Stereo constant-bitrate MP3 (LAME), built piece by piece as the audio streams in. */
export function createMp3Writer(sampleRate: number, kbps: number): AudioFileWriter {
  const encoder = new Mp3Encoder(2, sampleRate, kbps);
  const parts: BlobPart[] = [];
  const keep = (bytes: Uint8Array) => {
    if (bytes.length > 0) parts.push(new Uint8Array(bytes));
  };

  return {
    write: async (left, right) => {
      for (let pos = 0; pos < left.length; pos += BLOCK) {
        const end = Math.min(left.length, pos + BLOCK);
        keep(encoder.encodeBuffer(toInt16(left, pos, end), toInt16(right, pos, end)));
      }
    },
    finish: async () => {
      keep(encoder.flush());
      return { blob: new Blob(parts, { type: 'audio/mpeg' }), extension: 'mp3', mime: 'audio/mpeg' };
    },
  };
}
