/**
 * In-browser audio extractor and WAV encoder for sermon video and audio files.
 * Extracts audio tracks from MP4, WebM, MOV, and MKV video files directly in the browser
 * using the Web Audio API and resamples to high-clarity 16kHz mono WAV optimized for Deepgram Nova-3.
 */

export function isVideoFile(file: File): boolean {
  if (file.type && file.type.startsWith('video/')) return true;
  const name = file.name.toLowerCase();
  return (
    name.endsWith('.mp4') ||
    name.endsWith('.webm') ||
    name.endsWith('.mov') ||
    name.endsWith('.mkv') ||
    name.endsWith('.avi') ||
    name.endsWith('.m4v')
  );
}

/**
 * Encodes an AudioBuffer into a standard 16-bit PCM WAV Blob.
 */
export function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2; // 16-bit
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = length * blockAlign;
  const bufferSize = 44 + dataSize;

  const arrayBuffer = new ArrayBuffer(bufferSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF header
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');

  // fmt subchunk
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // SubChunk1Size (16 for PCM)
  view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample

  // data subchunk
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  // Interleave audio channels and write 16-bit clamped samples
  let offset = 44;
  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      // Convert float [-1.0, 1.0] to 16-bit signed integer [-32768, 32767]
      const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(offset, intSample, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Mixes stereo Float32 PCM directly into a compact 16-bit mono WAV Blob without
 * requiring AudioContext/OfflineAudioContext (ideal for timeline edit transcription).
 */
export function encodeStereoPcmToMonoWavBlob(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 16000,
): Blob {
  const length = Math.max(1, Math.min(left.length, right.length || left.length));
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = length * blockAlign;
  const bufferSize = 44 + dataSize;

  const arrayBuffer = new ArrayBuffer(bufferSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    const l = left[i] ?? 0;
    const r = right.length > i ? right[i] : l;
    const mono = Math.max(-1, Math.min(1, (l + r) * 0.5));
    view.setInt16(offset, mono < 0 ? mono * 0x8000 : mono * 0x7fff, true);
    offset += 2;
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Resamples any decoded AudioBuffer to the requested sample rate and channel count
 * via the browser's hardware-accelerated OfflineAudioContext.
 */
export async function resampleAudioBuffer(
  sourceBuffer: AudioBuffer,
  targetSampleRate = 48000,
  targetChannels = 2,
): Promise<AudioBuffer> {
  const duration = sourceBuffer.duration;
  const channels = Math.max(1, Math.min(2, targetChannels, sourceBuffer.numberOfChannels || 1));
  const targetLength = Math.max(1, Math.ceil(duration * targetSampleRate));

  const OfflineCtxClass =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (!OfflineCtxClass) {
    return sourceBuffer;
  }

  const offlineCtx = new OfflineCtxClass(channels, targetLength, targetSampleRate);
  const sourceNode = offlineCtx.createBufferSource();
  sourceNode.buffer = sourceBuffer;

  // OfflineAudioContext handles stereo/mono channel mixing cleanly when connected to destination.
  // Never pass output index 1 on an AudioBufferSourceNode (all channels share output 0).
  sourceNode.connect(offlineCtx.destination);

  sourceNode.start(0);
  return await offlineCtx.startRendering();
}

/**
 * Resamples any decoded AudioBuffer to a clean 16kHz mono AudioBuffer for speech recognition.
 */
export async function resampleToMono16k(sourceBuffer: AudioBuffer): Promise<AudioBuffer> {
  return resampleAudioBuffer(sourceBuffer, 16000, 1);
}

export interface ExtractedMediaAudio {
  audioBlob: Blob;
  duration: number;
  sampleRate: number;
  channels: number;
}

/**
 * Demuxes the audio track from a video or audio file into a crisp WAV Blob.
 */
export async function extractAudioFromMediaFile(
  file: Blob,
  onProgress?: (progress: number, message: string) => void,
  options?: {
    targetSampleRate?: number;
    targetChannels?: number;
    label?: string;
  },
): Promise<ExtractedMediaAudio> {
  const fileLabel = options?.label || (file instanceof File ? file.name : 'audio track');
  onProgress?.(0.1, `Reading ${fileLabel}…`);
  const rawBuf = await file.arrayBuffer();

  onProgress?.(0.35, 'Decoding audio track with Web Audio API…');
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();

  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(rawBuf);
  } finally {
    await ctx.close().catch(() => undefined);
  }

  const outRate = options?.targetSampleRate ?? Math.min(48000, decoded.sampleRate || 48000);
  const outChannels = options?.targetChannels ?? Math.min(2, decoded.numberOfChannels || 1);

  onProgress?.(0.65, `Encoding crisp ${Math.round(outRate / 1000)}kHz audio…`);
  const resampled =
    decoded.sampleRate === outRate && decoded.numberOfChannels === outChannels
      ? decoded
      : await resampleAudioBuffer(decoded, outRate, outChannels);

  onProgress?.(0.85, 'Encoding WAV audio blob…');
  const wavBlob = encodeAudioBufferToWav(resampled);

  onProgress?.(1.0, 'Audio extraction complete.');

  return {
    audioBlob: wavBlob,
    duration: decoded.duration,
    sampleRate: resampled.sampleRate,
    channels: resampled.numberOfChannels,
  };
}
