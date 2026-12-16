import type { Cut } from '../types/project';
import { getKeptSegments } from '../lib/timeMap';

export interface SplicedPcmAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  durationSec: number;
}

/**
 * Splices stereo PCM extracted for [clipRange.start, clipRange.end] by removing applied cuts,
 * applying 120ms equal-power crossfades across every cut seam, and applying a 1.5s fade-out at the end.
 */
export function spliceAudioWithCrossfades(
  rangeLeft: Float32Array,
  rangeRight: Float32Array,
  sampleRate: number,
  cuts: Cut[],
  clipRange: { start: number; end: number },
): SplicedPcmAudio {
  const segments = getKeptSegments(cuts, clipRange);
  if (segments.length === 0) {
    return {
      left: new Float32Array(0),
      right: new Float32Array(0),
      sampleRate,
      durationSec: 0,
    };
  }

  const editedDur = segments[segments.length - 1].editedEnd;
  const totalOutSamples = Math.max(0, Math.round(editedDur * sampleRate));
  const outL = new Float32Array(totalOutSamples);
  const outR = new Float32Array(totalOutSamples);

  const crossSamples = Math.round(0.12 * sampleRate); // 120 ms crossfade
  const halfCross = Math.floor(crossSamples / 2);

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx];
    const srcOffsetStart = Math.max(0, Math.round((seg.sourceStart - clipRange.start) * sampleRate));
    const dstOffsetStart = Math.round(seg.editedStart * sampleRate);
    const segSamples = Math.max(
      0,
      Math.min(
        totalOutSamples - dstOffsetStart,
        Math.round((seg.sourceEnd - seg.sourceStart) * sampleRate),
      ),
    );

    for (let i = 0; i < segSamples; i++) {
      const srcIdx = Math.min(rangeLeft.length - 1, srcOffsetStart + i);
      outL[dstOffsetStart + i] = rangeLeft[srcIdx] ?? 0;
      outR[dstOffsetStart + i] = rangeRight[srcIdx] ?? 0;
    }

    // Apply 120ms centered equal-power crossfade across the seam into the next segment
    if (sIdx < segments.length - 1) {
      const nextSeg = segments[sIdx + 1];
      const seamDst = dstOffsetStart + segSamples;
      const preCutPostTailStart = Math.round((seg.sourceEnd - clipRange.start) * sampleRate);
      const nextSrcStart = Math.round((nextSeg.sourceStart - clipRange.start) * sampleRate);

      for (let k = -halfCross; k < halfCross; k++) {
        const dstPos = seamDst + k;
        if (dstPos < 0 || dstPos >= totalOutSamples) continue;

        const t = (k + halfCross) / Math.max(1, crossSamples - 1);
        const wOut = Math.cos(t * Math.PI * 0.5);
        const wIn = Math.sin(t * Math.PI * 0.5);

        const outSampleIdx = Math.max(
          0,
          Math.min(rangeLeft.length - 1, preCutPostTailStart + k),
        );
        const inSampleIdx = Math.max(
          0,
          Math.min(rangeLeft.length - 1, nextSrcStart + k),
        );

        outL[dstPos] = (rangeLeft[outSampleIdx] ?? 0) * wOut + (rangeLeft[inSampleIdx] ?? 0) * wIn;
        outR[dstPos] = (rangeRight[outSampleIdx] ?? 0) * wOut + (rangeRight[inSampleIdx] ?? 0) * wIn;
      }
    }
  }

  // Apply 1.5 second audio fade-out at the end point
  const fadeOutSamples = Math.min(totalOutSamples, Math.round(1.5 * sampleRate));
  const fadeStartIdx = totalOutSamples - fadeOutSamples;
  for (let i = 0; i < fadeOutSamples; i++) {
    const p = i / Math.max(1, fadeOutSamples - 1);
    const gain = 0.5 * (1 + Math.cos(Math.PI * p));
    outL[fadeStartIdx + i] *= gain;
    outR[fadeStartIdx + i] *= gain;
  }

  return {
    left: outL,
    right: outR,
    sampleRate,
    durationSec: editedDur,
  };
}
