import type { AudioTransitionType, Project, TimelineMediaClip } from '../types/project';
import { decodeAudioRangeForExport } from '../lib/audioEngine';
import { evaluateElementTransformAndFx, integrateSpeedRamp } from '../lib/keyframes';
import { findSubproject, resolveSubprojectAtOffset } from '../lib/subprojects';
import { getMediaClipEnd, getNormalizedTracks } from '../lib/videoTimeline';
import { renderAudioTransitionWindow } from '../render/audioTransitions';
import { AUDIO_EFFECT_PREROLL_SEC, applyAudioEffects, audioEffectClips } from '../lib/audioEffects';

/**
 * Mixes all active audio tracks (`kind === 'audio'`) overlapping `[windowStartSec, windowEndSec]`
 * into stereo Float32Arrays, honoring Solo/Mute/Volume, clip Gain, any of the 50 Audio Transitions,
 * and audio effect clips (Effects tab).
 */
export async function mixTimelineAudioTracksToPcm(
  project: Project,
  windowStartSec: number,
  windowEndSec: number,
  sampleRate: number,
  resolveAudioBlob: (mediaId: string) => Promise<Blob | null>,
): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number }> {
  const safeStart = Math.max(0, windowStartSec);
  const safeEnd = Math.max(safeStart + 0.1, windowEndSec);
  const totalSamples = Math.max(1, Math.ceil((safeEnd - safeStart) * sampleRate));

  const effects = audioEffectClips(project).filter((e) => e.clip.end > safeStart && e.clip.start < safeEnd);
  // An effect already running when the window starts gets a little audio before it to warm up
  // (reverb tails, echoes), so playback and export sound continuous across window edges.
  const runningAtStart = effects.filter((e) => e.clip.start < safeStart);
  const warmStart = runningAtStart.length
    ? Math.max(0, Math.max(...runningAtStart.map((e) => e.clip.start)), safeStart - AUDIO_EFFECT_PREROLL_SEC)
    : safeStart;
  const preSamples = Math.max(0, Math.round((safeStart - warmStart) * sampleRate));
  const mixStart = safeStart - preSamples / sampleRate;

  const mixed = await mixTracksRaw(project, mixStart, safeEnd, preSamples + totalSamples, sampleRate, resolveAudioBlob);
  let masterL = mixed.left;
  let masterR = mixed.right;
  if (effects.length) {
    applyAudioEffects(effects, masterL, masterR, mixStart, sampleRate);
  }
  if (preSamples > 0) {
    masterL = masterL.slice(preSamples, preSamples + totalSamples);
    masterR = masterR.slice(preSamples, preSamples + totalSamples);
  }

  // Soft ceiling limiter to keep multi-track sums transparent and click-free
  for (let i = 0; i < totalSamples; i++) {
    if (Math.abs(masterL[i]) > 0.96) masterL[i] = Math.tanh(masterL[i]);
    if (Math.abs(masterR[i]) > 0.96) masterR[i] = Math.tanh(masterR[i]);
  }

  return { left: masterL, right: masterR, sampleRate };
}

/** Sums every active track into `totalSamples` samples from `safeStart` (no effects, no limiter). */
async function mixTracksRaw(
  project: Project,
  safeStart: number,
  safeEnd: number,
  totalSamples: number,
  sampleRate: number,
  resolveAudioBlob: (mediaId: string) => Promise<Blob | null>,
): Promise<{ left: Float32Array; right: Float32Array }> {
  const masterL = new Float32Array(totalSamples);
  const masterR = new Float32Array(totalSamples);

  const allTracks = getNormalizedTracks(project);
  const anySolo = allTracks.some((t) => t.solo);
  const activeTracks = allTracks.filter((t) => (anySolo ? Boolean(t.solo) : !t.muted));
  if (activeTracks.length === 0) {
    return { left: masterL, right: masterR };
  }

  const allClips = project.mediaClips ?? [];
  const decodedCache = new Map<
    string,
    { left: Float32Array; right: Float32Array; offsetSec: number }
  >();

  for (const track of activeTracks) {
    const trackVol = Math.max(0, Math.min(2, track.volume ?? 1));
    if (trackVol <= 0.001) continue;

    // Audio tracks play `kind === 'audio'` clips; Visual tracks play embedded audio of unified
    // `kind === 'video'` clips whenever audio has not been detached.
    const trackClips = allClips
      .filter((c) => {
        if (c.trackId !== track.id || c.muted) return false;
        if (track.kind === 'audio') return c.kind === 'audio';
        return (c.kind === 'video' || c.kind === 'subproject') && !c.audioDetached;
      })
      .sort((a, b) => a.timelineStart - b.timelineStart);
    if (trackClips.length === 0) continue;

    const trackL = new Float32Array(totalSamples);
    const trackR = new Float32Array(totalSamples);

    for (let idx = 0; idx < trackClips.length; idx++) {
      const clip = trackClips[idx];
      const clipEnd = getMediaClipEnd(clip);
      if (clipEnd <= safeStart || clip.timelineStart >= safeEnd) continue;

      const blob = await resolveAudioBlob(clip.mediaId);
      if (!blob) continue;

      const clipDur = Math.max(0.2, clipEnd - clip.timelineStart);
      const transType: AudioTransitionType = clip.audioTransitionIn?.type ?? 'none';
      const transDur =
        transType !== 'none'
          ? Math.min(clip.audioTransitionIn?.durationSec ?? 0.35, clipDur * 0.48)
          : 0.012;
      const padSec = Math.max(0.05, transDur);

      const subDef = clip.kind === 'subproject' ? findSubproject(project, clip.subprojectId) : undefined;
      const hasSpeedRamp =
        (clip.speed !== undefined && Math.abs(clip.speed - 1) > 0.01) ||
        Boolean(clip.keyframes?.speed && clip.keyframes.speed.length > 0);
      const rampedEndSrc = hasSpeedRamp
        ? clip.sourceStart + integrateSpeedRamp(clip.speed ?? 1, clip.keyframes?.speed, clipDur)
        : clip.sourceEnd;
      const maxSourceBound = Math.max(clip.mediaDurationSec, clip.sourceEnd, rampedEndSrc);
      // Plain clips: decode only the part of the source this window plays (plus transition padding).
      // Decoding the whole source made every Play of a long sermon decode ~30+ minutes of audio.
      const plain = !subDef && !hasSpeedRamp;
      const visStartSrc = clip.sourceStart + Math.max(0, safeStart - clip.timelineStart);
      const visEndSrc = clip.sourceStart + (Math.min(safeEnd, clipEnd) - clip.timelineStart);
      const srcFetchStart = subDef && subDef.segments.length > 0
        ? Math.max(0, Math.min(...subDef.segments.map((s) => s.sourceStart)) - padSec)
        : plain
          ? Math.max(0, visStartSrc - padSec)
          : Math.max(0, clip.sourceStart - padSec);
      const srcFetchEnd = subDef && subDef.segments.length > 0
        ? Math.max(...subDef.segments.map((s) => s.sourceEnd)) + padSec
        : plain
          ? Math.min(maxSourceBound, visEndSrc + padSec)
          : Math.min(maxSourceBound, Math.max(clip.sourceEnd, rampedEndSrc) + padSec);
      const cacheKey = `${clip.mediaId}:${srcFetchStart.toFixed(2)}:${srcFetchEnd.toFixed(2)}:${sampleRate}`;

      let pcm = decodedCache.get(cacheKey);
      if (!pcm) {
        const decoded = await decodeAudioRangeForExport(blob, srcFetchStart, srcFetchEnd, sampleRate);
        pcm = { left: decoded.left, right: decoded.right, offsetSec: srcFetchStart };
        decodedCache.set(cacheKey, pcm);
      }

      const dstStart = Math.max(0, Math.round((clip.timelineStart - safeStart) * sampleRate));
      const dstEnd = Math.min(totalSamples, Math.round((clipEnd - safeStart) * sampleRate));
      const hasVolKf = Boolean(clip.keyframes?.volume && clip.keyframes.volume.length > 0);
      const clipGain = Math.max(0, Math.min(2, clip.gain ?? 1)) * trackVol;

      for (let outIdx = dstStart; outIdx < dstEnd; outIdx++) {
        const tlSec = safeStart + outIdx / sampleRate;
        const localElapsed = Math.max(0, tlSec - clip.timelineStart);
        const srcOffset = hasSpeedRamp
          ? integrateSpeedRamp(clip.speed ?? 1, clip.keyframes?.speed, localElapsed)
          : localElapsed;
        const subOffset = clip.sourceStart + srcOffset;
        const srcSec = subDef
          ? resolveSubprojectAtOffset(project, clip.subprojectId, subOffset)?.sourceSec ?? subOffset
          : subOffset;
        const sPos = (srcSec - pcm.offsetSec) * sampleRate;
        // Without a speed change every output sample lands on a source sample; rounding (not
        // flooring) stops float error from picking the previous one, which made windows that
        // start mid-clip one sample late (tiny clicks at preview/export window edges).
        const s0 = hasSpeedRamp ? Math.floor(sPos + 1e-6) : Math.round(sPos);
        if (s0 >= 0 && s0 < pcm.left.length) {
          const s1 = Math.min(pcm.left.length - 1, s0 + 1);
          const frac = hasSpeedRamp ? sPos - s0 : 0;
          const sampleL = (pcm.left[s0] ?? 0) * (1 - frac) + (pcm.left[s1] ?? 0) * frac;
          const sampleR = (pcm.right[s0] ?? 0) * (1 - frac) + (pcm.right[s1] ?? 0) * frac;
          const gainAtT = hasVolKf
            ? Math.max(0, Math.min(2, evaluateElementTransformAndFx(clip, localElapsed, 1).volume)) * trackVol
            : clipGain;
          trackL[outIdx] = sampleL * gainAtT;
          trackR[outIdx] = sampleR * gainAtT;
        }
      }

      // Apply Audio Transition at seam with previous clip OR standalone fade-in from silence
      if (clip.audioTransitionIn && clip.audioTransitionIn.type !== 'none') {
        const seamSec = clip.timelineStart;
        if (seamSec >= safeStart - transDur && seamSec <= safeEnd + transDur) {
          const prevClip: TimelineMediaClip | undefined = idx > 0 ? trackClips[idx - 1] : undefined;
          const prevTouches =
            prevClip !== undefined && Math.abs(clip.timelineStart - getMediaClipEnd(prevClip)) < 0.08;

          const winSamples = Math.max(128, Math.round(transDur * sampleRate));
          const halfWin = Math.floor(winSamples / 2);
          const seamOutIdx = Math.round((seamSec - safeStart) * sampleRate);

          const outTailL = new Float32Array(winSamples);
          const outTailR = new Float32Array(winSamples);
          const inHeadL = new Float32Array(winSamples);
          const inHeadR = new Float32Array(winSamples);

          // Sample incoming head
          for (let k = 0; k < winSamples; k++) {
            const relFromStart = prevTouches ? (k - halfWin) / sampleRate : k / sampleRate;
            const inSrcSec = clip.sourceStart + relFromStart;
            const sIdx = Math.round((inSrcSec - pcm.offsetSec) * sampleRate);
            if (sIdx >= 0 && sIdx < pcm.left.length) {
              inHeadL[k] = (pcm.left[sIdx] ?? 0) * clipGain;
              inHeadR[k] = (pcm.right[sIdx] ?? 0) * clipGain;
            }
          }

          // Sample outgoing tail if adjacent clip exists
          if (prevTouches && prevClip) {
            const prevBlob = await resolveAudioBlob(prevClip.mediaId);
            if (prevBlob) {
              const pEnd = getMediaClipEnd(prevClip);
              const pGain = Math.max(0, Math.min(2, prevClip.gain ?? 1)) * trackVol;
              const pFetchStart = Math.max(0, prevClip.sourceEnd - padSec - 0.5);
              const pFetchEnd = Math.min(Math.max(prevClip.mediaDurationSec, prevClip.sourceEnd + padSec), prevClip.sourceEnd + padSec);
              const pKey = `${prevClip.mediaId}:${pFetchStart.toFixed(2)}:${pFetchEnd.toFixed(2)}:${sampleRate}`;
              let prevPcm = decodedCache.get(pKey);
              if (!prevPcm) {
                const decodedPrev = await decodeAudioRangeForExport(prevBlob, pFetchStart, pFetchEnd, sampleRate);
                prevPcm = { left: decodedPrev.left, right: decodedPrev.right, offsetSec: pFetchStart };
                decodedCache.set(pKey, prevPcm);
              }
              for (let k = 0; k < winSamples; k++) {
                const srcSec = prevClip.sourceEnd + (k - halfWin) / sampleRate;
                const sIdx = Math.round((srcSec - prevPcm.offsetSec) * sampleRate);
                if (sIdx >= 0 && sIdx < prevPcm.left.length && pEnd > safeStart) {
                  outTailL[k] = (prevPcm.left[sIdx] ?? 0) * pGain;
                  outTailR[k] = (prevPcm.right[sIdx] ?? 0) * pGain;
                }
              }
            }
          }

          const blended = renderAudioTransitionWindow(
            outTailL,
            outTailR,
            inHeadL,
            inHeadR,
            sampleRate,
            clip.audioTransitionIn.type,
          );

          const writeOrigin = prevTouches ? seamOutIdx - halfWin : seamOutIdx;
          for (let k = 0; k < winSamples; k++) {
            const pos = writeOrigin + k;
            if (pos >= 0 && pos < totalSamples) {
              trackL[pos] = blended.left[k];
              trackR[pos] = blended.right[k];
            }
          }
        }
      }

      // Apply standalone Audio Transition Out (tail decay/muffle/tape-stop/reverb into silence)
      if (clip.audioTransitionOut && clip.audioTransitionOut.type !== 'none') {
        const outDur = Math.min(
          clip.audioTransitionOut.durationSec || 0.35,
          (clipEnd - clip.timelineStart) * 0.48,
        );
        const outWinSamples = Math.max(128, Math.round(outDur * sampleRate));
        const nextClip: TimelineMediaClip | undefined =
          idx < trackClips.length - 1 ? trackClips[idx + 1] : undefined;
        const nextSeamHandled =
          nextClip !== undefined &&
          Math.abs(nextClip.timelineStart - clipEnd) < 0.08 &&
          nextClip.audioTransitionIn &&
          nextClip.audioTransitionIn.type !== 'none';

        if (!nextSeamHandled && clipEnd >= safeStart - outDur && clipEnd - outDur <= safeEnd + outDur) {
          const tailL = new Float32Array(outWinSamples);
          const tailR = new Float32Array(outWinSamples);
          const emptyL = new Float32Array(outWinSamples);
          const emptyR = new Float32Array(outWinSamples);
          const startSrcSec = clip.sourceEnd - outDur;
          for (let k = 0; k < outWinSamples; k++) {
            const sIdx = Math.round((startSrcSec + k / sampleRate - pcm.offsetSec) * sampleRate);
            if (sIdx >= 0 && sIdx < pcm.left.length) {
              tailL[k] = (pcm.left[sIdx] ?? 0) * clipGain;
              tailR[k] = (pcm.right[sIdx] ?? 0) * clipGain;
            }
          }
          const fadedOut = renderAudioTransitionWindow(
            tailL,
            tailR,
            emptyL,
            emptyR,
            sampleRate,
            clip.audioTransitionOut.type,
          );
          const dstFadeOrigin = Math.round((clipEnd - outDur - safeStart) * sampleRate);
          for (let k = 0; k < outWinSamples; k++) {
            const pos = dstFadeOrigin + k;
            if (pos >= 0 && pos < totalSamples) {
              trackL[pos] = fadedOut.left[k];
              trackR[pos] = fadedOut.right[k];
            }
          }
        }
      }
    }

    for (let i = 0; i < totalSamples; i++) {
      masterL[i] += trackL[i];
      masterR[i] += trackR[i];
    }
  }

  return { left: masterL, right: masterR };
}
