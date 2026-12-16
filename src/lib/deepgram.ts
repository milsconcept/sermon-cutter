export interface DeepgramWordItem {
  word: string;
  punctuated_word?: string;
  start: number;
  end: number;
}

export function deepgramWordsToSrt(words: DeepgramWordItem[]): string {
  const fmtTs = (sec: number) => {
    const msTotal = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(msTotal / 3600000);
    const m = Math.floor((msTotal % 3600000) / 60000);
    const s = Math.floor((msTotal % 60000) / 1000);
    const ms = msTotal % 1000;
    const p2 = (n: number) => String(n).padStart(2, '0');
    return `${p2(h)}:${p2(m)}:${p2(s)},${String(ms).padStart(3, '0')}`;
  };

  return words
    .map(
      (w, idx) =>
        `${idx + 1}\n${fmtTs(w.start)} --> ${fmtTs(Math.max(w.end, w.start + 0.05))}\n${
          w.punctuated_word ?? w.word
        }\n`,
    )
    .join('\n');
}

export async function transcribeAudioWithDeepgram(opts: {
  blob: Blob;
  apiKey: string;
  durationSec?: number;
  onProgress: (progress: number, message: string) => void;
}): Promise<string> {
  const { blob, apiKey, durationSec = 0, onProgress } = opts;
  const totalMb = (blob.size / (1024 * 1024)).toFixed(1);

  const json = await new Promise<{
    results?: {
      channels?: Array<{
        alternatives?: Array<{
          words?: DeepgramWordItem[];
        }>;
      }>;
    };
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stageTimer: ReturnType<typeof setInterval> | null = null;
    let processStartedAt = 0;

    const cleanupTimer = () => {
      if (stageTimer !== null) {
        clearInterval(stageTimer);
        stageTimer = null;
      }
    };

    xhr.open(
      'POST',
      'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true',
      true,
    );
    xhr.setRequestHeader('Authorization', `Token ${apiKey.trim()}`);
    xhr.setRequestHeader('Content-Type', blob.type || 'audio/mpeg');

    onProgress(0.02, `Preparing audio upload (${totalMb} MB)…`);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const frac = ev.loaded / ev.total;
        const loadedMb = (ev.loaded / (1024 * 1024)).toFixed(1);
        onProgress(
          0.02 + frac * 0.46,
          `Uploading audio to Deepgram (${loadedMb} / ${totalMb} MB)…`,
        );
      }
    };

    xhr.upload.onload = () => {
      processStartedAt = Date.now();
      onProgress(0.5, 'Upload complete — Deepgram Nova-3 transcribing audio…');
      const estTranscribeMs = Math.max(8000, Math.min(90000, (durationSec || 600) * 35));
      stageTimer = setInterval(() => {
        const elapsedMs = Date.now() - processStartedAt;
        const p = 0.5 + 0.44 * (1 - Math.exp(-elapsedMs / estTranscribeMs));
        const elapsedSec = Math.floor(elapsedMs / 1000);
        onProgress(
          Math.min(0.94, p),
          `Deepgram Nova-3 transcribing audio (${elapsedSec}s)…`,
        );
      }, 280);
    };

    xhr.onload = () => {
      cleanupTimer();
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`Deepgram HTTP ${xhr.status}`));
        return;
      }
      try {
        onProgress(0.96, 'Formatting word-level timestamps…');
        const parsed = JSON.parse(xhr.responseText);
        resolve(parsed);
      } catch (err) {
        reject(
          new Error(`Invalid Deepgram JSON response: ${(err as Error).message}`, {
            cause: err,
          }),
        );
      }
    };

    xhr.onerror = () => {
      cleanupTimer();
      reject(new Error('Network error communicating with Deepgram API.'));
    };

    xhr.onabort = () => {
      cleanupTimer();
      reject(new Error('Deepgram transcription canceled.'));
    };

    xhr.send(blob);
  });

  const dgWords = json.results?.channels?.[0]?.alternatives?.[0]?.words ?? [];
  if (dgWords.length === 0) {
    throw new Error('Deepgram returned 0 words.');
  }
  onProgress(0.99, `Importing ${dgWords.length.toLocaleString()} words…`);
  return deepgramWordsToSrt(dgWords);
}
