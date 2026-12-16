import { describe, expect, it, vi } from 'vitest';
import {
  extractYoutubeVideoId,
  isValidYoutubeUrl,
  parseJson3Subtitles,
  parseVttSubtitles,
  parseXmlSubtitles,
  secToYtTimestamp,
} from '../../server/localStudioPlugin';
import { resampleToMono16k } from '../lib/videoAudioExtractor';
import { decodeAudioRangeForExport } from '../lib/audioEngine';

describe('localStudioPlugin YouTube transcript & section helpers', () => {
  it('validates YouTube URLs safely and extracts video IDs across formats', () => {
    expect(isValidYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(extractYoutubeVideoId('https://www.youtube.com/watch?v=iy_X6KtdiyU')).toBe('iy_X6KtdiyU');
    expect(extractYoutubeVideoId('https://youtu.be/iy_X6KtdiyU?t=120')).toBe('iy_X6KtdiyU');
    expect(extractYoutubeVideoId('https://www.youtube.com/live/abc123XYZ?feature=share')).toBe('abc123XYZ');
    expect(extractYoutubeVideoId('https://www.youtube.com/shorts/short99_id')).toBe('short99_id');
    expect(isValidYoutubeUrl('https://evil-youtube.com/watch?v=123')).toBe(false);
    expect(isValidYoutubeUrl('file:///etc/passwd')).toBe(false);
    expect(isValidYoutubeUrl('not a url')).toBe(false);
  });

  it('formats timestamps cleanly for yt-dlp --download-sections', () => {
    expect(secToYtTimestamp(0)).toBe('00:00:00.000');
    expect(secToYtTimestamp(75.5)).toBe('00:01:15.500');
    expect(secToYtTimestamp(3661.25)).toBe('01:01:01.250');
  });

  it('parses YouTube json3 auto-captions into deduplicated WordTokens and lines', () => {
    const sampleJson3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 2500,
          segs: [{ utf8: '[Music]' }],
        },
        {
          tStartMs: 4000,
          dDurationMs: 2500,
          segs: [
            { utf8: 'Why', tOffsetMs: 0 },
            { utf8: ' wait for', tOffsetMs: 300 },
            { utf8: ' tomorrow?', tOffsetMs: 900 },
          ],
        },
        {
          tStartMs: 4100,
          dDurationMs: 800,
          segs: [{ utf8: 'tomorrow?', tOffsetMs: 750 }],
        },
      ],
    });

    const res = parseJson3Subtitles(sampleJson3);
    expect(res.words.map((w) => w.text)).toEqual(['Why', 'wait', 'for', 'tomorrow?']);
    expect(res.words[0].start).toBeCloseTo(4, 2);
    expect(res.lines.length).toBe(1);
    expect(res.lines[0].text).toBe('Why wait for tomorrow?');
  });

  it('parses VTT and timedtext XML (srv3 & standard) fallback subtitles cleanly', () => {
    const sampleVtt = `WEBVTT

00:00:10.000 --> 00:00:13.000
Grace unlocks the closed door.

00:00:10.000 --> 00:00:13.000
Grace unlocks the closed door.
`;
    const res = parseVttSubtitles(sampleVtt);
    expect(res.words.length).toBe(5);
    expect(res.words[0].start).toBeCloseTo(10, 1);
    expect(res.lines[0].text).toBe('Grace unlocks the closed door.');

    const sampleSrv3 = `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>
<p t="49200" d="2600" w="1"><s ac="0">Hey,</s><s t="500" ac="0"> church family!</s></p>
</body></timedtext>`;
    const xmlRes = parseXmlSubtitles(sampleSrv3);
    expect(xmlRes.words.map((w) => w.text)).toEqual(['Hey,', 'church', 'family!']);
    expect(xmlRes.words[0].start).toBeCloseTo(49.2, 1);

    const stdXml = `<transcript><text start="12.5" dur="3.0">Welcome back to base &amp; purpose.</text></transcript>`;
    const stdRes = parseXmlSubtitles(stdXml);
    expect(stdRes.lines[0].text).toBe('Welcome back to base & purpose.');
  });
});

describe('videoAudioExtractor multi-channel downmix', () => {
  it('resamples stereo AudioBuffer to 16kHz mono without connecting invalid output index 1', async () => {
    const connectSpy = vi.fn();
    const startSpy = vi.fn();
    const renderedMono = { numberOfChannels: 1, sampleRate: 16000, length: 16000, duration: 1 };

    const MockOfflineCtx = vi.fn().mockImplementation(function (this: unknown) {
      return {
        destination: { __dest: true },
        createBufferSource: () => ({
          buffer: null,
          connect: connectSpy,
          start: startSpy,
        }),
        createChannelMerger: () => {
          throw new Error('Should not create ChannelMerger');
        },
        startRendering: async () => renderedMono,
      };
    });

    const origOffline = (window as unknown as Record<string, unknown>).OfflineAudioContext;
    (window as unknown as Record<string, unknown>).OfflineAudioContext = MockOfflineCtx;
    try {
      const stereoInput = {
        numberOfChannels: 2,
        sampleRate: 48000,
        length: 48000,
        duration: 1.0,
      } as unknown as AudioBuffer;

      const out = await resampleToMono16k(stereoInput);
      expect(out).toBe(renderedMono);
      expect(connectSpy).toHaveBeenCalledTimes(1);
      // Only connects directly to destination without passing output index 1
      expect(connectSpy.mock.calls[0].length).toBe(1);
    } finally {
      (window as unknown as Record<string, unknown>).OfflineAudioContext = origOffline;
    }
  });

  it('decodeAudioRangeForExport upsamples 16kHz audio to 48kHz without zero-sample dropouts', async () => {
    const srcRate = 16000;
    const srcLen = 16000; // 1.0s constant signal = 0.5
    const mono = new Float32Array(srcLen).fill(0.5);
    const mockDecoded = {
      sampleRate: srcRate,
      length: srcLen,
      numberOfChannels: 1,
      getChannelData: () => mono,
    };

    const MockAudioCtx = vi.fn().mockImplementation(function (this: unknown) {
      return {
        decodeAudioData: async () => mockDecoded,
        close: async () => undefined,
      };
    });

    const origCtx = (window as unknown as Record<string, unknown>).AudioContext;
    (window as unknown as Record<string, unknown>).AudioContext = MockAudioCtx;
    try {
      const buf = new ArrayBuffer(4);
      const dummyBlob = {
        type: 'audio/wav',
        size: 4,
        slice: () => ({ arrayBuffer: async () => buf }),
        arrayBuffer: async () => buf,
      } as unknown as Blob;
      const res = await decodeAudioRangeForExport(dummyBlob, 0.1, 0.6, 48000);
      expect(res.sampleRate).toBe(48000);
      // Every single sample across [0.1s..0.6s] must stay ~0.5 with zero zero-drop spikes
      let minVal = 1;
      for (let i = 0; i < res.left.length - 10; i++) {
        if (res.left[i] < minVal) minVal = res.left[i];
      }
      expect(minVal).toBeCloseTo(0.5, 4);
    } finally {
      (window as unknown as Record<string, unknown>).AudioContext = origCtx;
    }
  });
});

