import type { AudioTransitionType } from '../types/project';

export interface AudioTransitionDescriptor {
  id: AudioTransitionType;
  label: string;
  category:
    | 'Fade & Crossfade'
    | 'Filter & EQ'
    | 'Echo & Space'
    | 'Analog & Pitch'
    | 'Stereo & Stinger';
  description: string;
}

export const AUDIO_TRANSITION_CATALOG: AudioTransitionDescriptor[] = [
  // Fade & Crossfade (10)
  { id: 'none', label: 'Hard Cut', category: 'Fade & Crossfade', description: 'Instant sample splice with zero crossfade.' },
  { id: 'micro-declick', label: 'Micro De-Click (10ms)', category: 'Fade & Crossfade', description: 'Ultra-short splice window eliminating digital clicks.' },
  { id: 'linear-fade', label: 'Linear Crossfade', category: 'Fade & Crossfade', description: 'Straight gain cross-ramp across clips.' },
  { id: 'equal-power', label: 'Equal-Power Cosine', category: 'Fade & Crossfade', description: 'Constant perceived loudness cosine/sine curve.' },
  { id: 'exponential-cross', label: 'Exponential Crossfade', category: 'Fade & Crossfade', description: 'Snappy tail curve preserving punch on beat cuts.' },
  { id: 's-curve-smooth', label: 'S-Curve Smoothstep', category: 'Fade & Crossfade', description: 'Slow start and end with gentle midpoint blend.' },
  { id: 'dip-silence', label: 'Dip to Silence', category: 'Fade & Crossfade', description: 'Brief breath dip to 0 before rising on incoming.' },
  { id: 'quick-duck', label: 'Quick 35% Duck', category: 'Fade & Crossfade', description: 'Ducks midpoint volume to avoid word mud.' },
  { id: 'overlap-swell', label: 'Overlap Swell Boost', category: 'Fade & Crossfade', description: 'Warm energy crest across music or chorus transitions.' },
  { id: 'logarithmic-tail', label: 'Long Logarithmic Tail', category: 'Fade & Crossfade', description: 'Lingers softly under incoming voice entry.' },

  // Filter & EQ (10)
  { id: 'lowpass-muffle', label: 'Low-Pass Warm Muffle', category: 'Filter & EQ', description: 'Sweeps highs down on outgoing, opens cleanly on incoming.' },
  { id: 'highpass-thin', label: 'High-Pass Thin Sweep', category: 'Filter & EQ', description: 'Cuts bass weight before slamming full-range beat back in.' },
  { id: 'bandpass-radio', label: 'Radio Bandpass Bridge', category: 'Filter & EQ', description: 'Narrow midrange focus across transition window.' },
  { id: 'telephone-eq', label: 'Telephone Lo-Fi EQ', category: 'Filter & EQ', description: 'Retro telephony filter morph into crystal studio audio.' },
  { id: 'sub-bass-drop', label: 'Sub-Bass Warm Drop', category: 'Filter & EQ', description: 'Isolates deep lows with synthesized sub transition.' },
  { id: 'air-shelf-shimmer', label: 'Air Shelf Lift', category: 'Filter & EQ', description: 'Accentuates sparkling highs across vocal splice.' },
  { id: 'notch-scoop', label: 'Midrange Vocal Scoop', category: 'Filter & EQ', description: 'Carves vocal fundamentals briefly so speech edits breathe.' },
  { id: 'tilt-warm-to-bright', label: 'Warm-to-Bright Tilt', category: 'Filter & EQ', description: 'Out darkens downward while in brightens upward.' },
  { id: 'vowel-formant-sweep', label: 'Formant Synth Sweep', category: 'Filter & EQ', description: 'Resonant sweeping bandpass filter effect.' },
  { id: 'muffled-underwater', label: 'Deep Underwater Sweep', category: 'Filter & EQ', description: 'Heavy submerged low-pass wave between scenes.' },

  // Echo & Space (10)
  { id: 'delay-throw', label: 'Vocal Delay Throw', category: 'Echo & Space', description: 'Spills last syllable echoes smoothly over incoming start.' },
  { id: 'slapback-echo', label: '95ms Slapback Room', category: 'Echo & Space', description: 'Tight live room slap echo softening hard edits.' },
  { id: 'ping-pong-echo', label: 'Stereo Ping-Pong Delay', category: 'Echo & Space', description: 'Bounces outgoing echoes alternating Left / Right.' },
  { id: 'cathedral-wash', label: 'Cathedral Reverb Wash', category: 'Echo & Space', description: 'Lush long sanctuary tail bridging disparate clips.' },
  { id: 'room-bloom', label: 'Natural Hall Bloom', category: 'Echo & Space', description: 'Subtle acoustic hall reflection bloom.' },
  { id: 'shimmer-tail', label: 'Shimmer Octave Tail', category: 'Echo & Space', description: 'Ethereal octave-up harmonic worship reverb wash.' },
  { id: 'dub-feedback', label: 'Dark Dub Echo Decay', category: 'Echo & Space', description: 'Warm filtered delay decay fading cleanly out.' },
  { id: 'reverse-preverb', label: 'Reverse Vacuum Pre-Verb', category: 'Echo & Space', description: 'Backwards suction swell leading straight into clip start.' },
  { id: 'ghost-pre-echo', label: 'Whisper Pre-Echo Lead-In', category: 'Echo & Space', description: 'Faint anticipatory whisper swell from incoming audio.' },
  { id: 'gated-verb-snap', label: 'Gated Reverb Snap', category: 'Echo & Space', description: 'Dense reverb tail clipped sharply at incoming downbeat.' },

  // Analog & Pitch (10)
  { id: 'tape-stop', label: 'Analog Tape Stop', category: 'Analog & Pitch', description: 'Slows pitch down cleanly to rest before cut.' },
  { id: 'tape-start', label: 'Tape Spin-Up Start', category: 'Analog & Pitch', description: 'Incoming clip ramps speed from low pitch to 1x.' },
  { id: 'vinyl-brake', label: 'Turntable Vinyl Brake', category: 'Analog & Pitch', description: 'Steep DJ turntable power-off deceleration.' },
  { id: 'vinyl-spinback', label: 'DJ Vinyl Spinback', category: 'Analog & Pitch', description: 'Rapid backward tape scrub transition.' },
  { id: 'pitch-dip', label: 'Smooth Pitch Sag', category: 'Analog & Pitch', description: 'Brief downward pitch bend gliding between clips.' },
  { id: 'wow-flutter-fade', label: 'Cassette Wow & Flutter', category: 'Analog & Pitch', description: 'Nostalgic analog speed wobble blend.' },
  { id: 'bitcrush-fade', label: '8-Bit Crunch Fade', category: 'Analog & Pitch', description: 'Digital stepped sample-reduction texture fade.' },
  { id: 'sample-hold-freeze', label: 'Micro-Stutter Freeze', category: 'Analog & Pitch', description: 'Rhythmic micro-slice repeat into incoming beat.' },
  { id: 'cassette-click-fade', label: 'Mechanical Relay Fade', category: 'Analog & Pitch', description: 'Soft analog deck switch thump plus warm fade.' },
  { id: 'saturation-warmth', label: 'Tube Drive Bridge', category: 'Analog & Pitch', description: 'Adds warm harmonic saturation across blend.' },

  // Stereo & Stinger (10)
  { id: 'pan-left-to-right', label: 'Pan Left → Right', category: 'Stereo & Stinger', description: 'Outgoing exits Left while incoming sweeps in from Right.' },
  { id: 'pan-right-to-left', label: 'Pan Right → Left', category: 'Stereo & Stinger', description: 'Outgoing exits Right while incoming sweeps in from Left.' },
  { id: 'stereo-widen-in', label: 'Mono → Wide Stereo Bloom', category: 'Stereo & Stinger', description: 'Narrows outgoing center before blossoming incoming stereo.' },
  { id: 'stereo-collapse', label: 'Stereo → Center Focus', category: 'Stereo & Stinger', description: 'Tightens wide music toward focused vocal center.' },
  { id: 'tremolo-pulse', label: '1/8th Tremolo Gate', category: 'Stereo & Stinger', description: 'Rhythmic amplitude shimmer pulsing across cut.' },
  { id: 'trance-gate', label: 'Staccato Rhythm Gate', category: 'Stereo & Stinger', description: 'Crisp gated chopper crossfade.' },
  { id: 'noise-whoosh', label: 'Air Whoosh Riser', category: 'Stereo & Stinger', description: 'Filtered cinematic breath/air riser smoothing jump cuts.' },
  { id: 'sub-boom-impact', label: 'Cinema Sub Boom Impact', category: 'Stereo & Stinger', description: 'Low-end 80Hz→34Hz impact hit punctuation at beat seam.' },
  { id: 'reverse-cymbal-swell', label: 'Airy High-Freq Swell', category: 'Stereo & Stinger', description: 'Shimmering high-band crest peaking at transition downbeat.' },
  { id: 'whisper-duet', label: 'Under-Bed Whisper Overlap', category: 'Stereo & Stinger', description: 'Tucks outgoing gently -10dB underneath clean incoming.' },
];

export const AUDIO_TRANSITION_KEYS: AudioTransitionType[] = AUDIO_TRANSITION_CATALOG.map((t) => t.id);

export const AUDIO_TRANSITION_LABELS: Record<AudioTransitionType, string> = Object.fromEntries(
  AUDIO_TRANSITION_CATALOG.map((item) => [item.id, item.label]),
) as Record<AudioTransitionType, string>;

function clampSample(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-0.98, Math.min(0.98, v));
}

function sampleLerp(arr: Float32Array, floatIdx: number): number {
  const n = arr.length;
  if (n === 0) return 0;
  const clamped = Math.max(0, Math.min(n - 1, floatIdx));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(n - 1, i0 + 1);
  const frac = clamped - i0;
  return (arr[i0] ?? 0) * (1 - frac) + (arr[i1] ?? 0) * frac;
}

function deterministicNoise(idx: number): number {
  const x = Math.sin(idx * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * Computes a deterministic stereo PCM transition buffer blending `outTail` into `inHead`
 * for any of the 50 supported AudioTransitionType engines.
 */
export function renderAudioTransitionWindow(
  outTailL: Float32Array,
  outTailR: Float32Array,
  inHeadL: Float32Array,
  inHeadR: Float32Array,
  sampleRate: number,
  type: AudioTransitionType,
): { left: Float32Array; right: Float32Array } {
  const n = Math.min(outTailL.length, outTailR.length, inHeadL.length, inHeadR.length);
  const resL = new Float32Array(n);
  const resR = new Float32Array(n);
  if (n === 0) return { left: resL, right: resR };

  if (type === 'none') {
    const mid = Math.floor(n / 2);
    for (let i = 0; i < n; i++) {
      resL[i] = i < mid ? outTailL[i] : inHeadL[i];
      resR[i] = i < mid ? outTailR[i] : inHeadR[i];
    }
    return { left: resL, right: resR };
  }

  if (type === 'micro-declick') {
    const mid = Math.floor(n / 2);
    const halfMicro = Math.min(mid, Math.max(16, Math.round(0.005 * sampleRate)));
    for (let i = 0; i < n; i++) {
      if (i < mid - halfMicro) {
        resL[i] = outTailL[i];
        resR[i] = outTailR[i];
      } else if (i > mid + halfMicro) {
        resL[i] = inHeadL[i];
        resR[i] = inHeadR[i];
      } else {
        const p = (i - (mid - halfMicro)) / Math.max(1, halfMicro * 2);
        const wo = Math.cos(p * Math.PI * 0.5);
        const wi = Math.sin(p * Math.PI * 0.5);
        resL[i] = outTailL[i] * wo + inHeadL[i] * wi;
        resR[i] = outTailR[i] * wo + inHeadR[i] * wi;
      }
    }
    return { left: resL, right: resR };
  }

  // State variables for filters, tape phase, echoes, and modulation
  let lpOutL = 0;
  let lpOutR = 0;
  let lpInL = 0;
  let lpInR = 0;
  let hpOutL = 0;
  let hpOutR = 0;
  let hpPrevOutL = 0;
  let hpPrevOutR = 0;
  let hpInL = 0;
  let hpInR = 0;
  let hpPrevInL = 0;
  let hpPrevInR = 0;
  let tapeOutPos = 0;
  let tapeInPos = 0;
  let noiseEnv = 0;
  let boomPhase = 0;
  let holdL = 0;
  let holdR = 0;

  const dSlap = Math.max(1, Math.round(0.095 * sampleRate));
  const dThrow = Math.max(1, Math.round(0.18 * sampleRate));
  const dHall = [0.029, 0.047, 0.071, 0.113].map((s) => Math.max(1, Math.round(s * sampleRate)));
  const holdStep = Math.max(128, Math.round(0.045 * sampleRate));

  for (let i = 0; i < n; i++) {
    const p = i / Math.max(1, n - 1);
    let oL = outTailL[i] ?? 0;
    let oR = outTailR[i] ?? 0;
    let iL = inHeadL[i] ?? 0;
    let iR = inHeadR[i] ?? 0;

    let wOut = Math.cos(p * Math.PI * 0.5);
    let wIn = Math.sin(p * Math.PI * 0.5);

    switch (type) {
      case 'linear-fade':
        wOut = 1 - p;
        wIn = p;
        break;
      case 'equal-power':
        break;
      case 'exponential-cross':
        wOut = Math.pow(1 - p, 2.2);
        wIn = Math.pow(p, 2.2);
        break;
      case 's-curve-smooth': {
        const s = p * p * (3 - 2 * p);
        wOut = 1 - s;
        wIn = s;
        break;
      }
      case 'dip-silence':
        wOut = p < 0.48 ? Math.cos((p / 0.48) * Math.PI * 0.5) : 0;
        wIn = p > 0.52 ? Math.sin(((p - 0.52) / 0.48) * Math.PI * 0.5) : 0;
        break;
      case 'quick-duck': {
        const dip = 1 - 0.55 * Math.sin(p * Math.PI);
        wOut *= dip;
        wIn *= dip;
        break;
      }
      case 'overlap-swell': {
        const boost = 1 + 0.28 * Math.sin(p * Math.PI);
        wOut *= boost;
        wIn *= boost;
        break;
      }
      case 'logarithmic-tail':
        wOut = Math.pow(1 - p, 0.55);
        wIn = Math.pow(p, 1.5);
        break;
      case 'lowpass-muffle':
      case 'muffled-underwater': {
        const steep = type === 'muffled-underwater' ? 0.025 : 0.06;
        const aOut = Math.max(steep, 1 - p * (1 - steep));
        const aIn = Math.max(steep, p);
        lpOutL += aOut * (oL - lpOutL);
        lpOutR += aOut * (oR - lpOutR);
        lpInL += aIn * (iL - lpInL);
        lpInR += aIn * (iR - lpInR);
        oL = lpOutL;
        oR = lpOutR;
        iL = lpInL;
        iR = lpInR;
        break;
      }
      case 'highpass-thin': {
        const a = 0.88 + 0.1 * Math.sin(p * Math.PI);
        hpOutL = a * (hpOutL + oL - hpPrevOutL);
        hpOutR = a * (hpOutR + oR - hpPrevOutR);
        hpPrevOutL = outTailL[i];
        hpPrevOutR = outTailR[i];
        hpInL = a * (hpInL + iL - hpPrevInL);
        hpInR = a * (hpInR + iR - hpPrevInR);
        hpPrevInL = inHeadL[i];
        hpPrevInR = inHeadR[i];
        oL = oL * (1 - p * 0.8) + hpOutL * (p * 0.8);
        oR = oR * (1 - p * 0.8) + hpOutR * (p * 0.8);
        iL = iL * p + hpInL * (1 - p);
        iR = iR * p + hpInR * (1 - p);
        break;
      }
      case 'bandpass-radio':
      case 'telephone-eq':
      case 'vowel-formant-sweep': {
        const center = type === 'vowel-formant-sweep' ? 0.08 + 0.3 * Math.sin(p * Math.PI * 2) : 0.22;
        lpOutL += center * (oL - lpOutL);
        lpOutR += center * (oR - lpOutR);
        hpOutL = 0.92 * (hpOutL + lpOutL - hpPrevOutL);
        hpOutR = 0.92 * (hpOutR + lpOutR - hpPrevOutR);
        hpPrevOutL = lpOutL;
        hpPrevOutR = lpOutR;
        const mix = Math.sin(p * Math.PI);
        oL = oL * (1 - mix) + hpOutL * mix * 1.4;
        oR = oR * (1 - mix) + hpOutR * mix * 1.4;
        break;
      }
      case 'sub-bass-drop': {
        lpOutL += 0.04 * (oL - lpOutL);
        lpOutR += 0.04 * (oR - lpOutR);
        oL = oL * (1 - p) + lpOutL * p * 1.6;
        oR = oR * (1 - p) + lpOutR * p * 1.6;
        const freq = 90 - 52 * p;
        boomPhase += (2 * Math.PI * freq) / sampleRate;
        const sub = Math.sin(boomPhase) * Math.sin(p * Math.PI) * 0.22;
        oL += sub;
        oR += sub;
        break;
      }
      case 'air-shelf-shimmer':
      case 'tilt-warm-to-bright': {
        const hiOut = oL - lpOutL;
        const hiOutR = oR - lpOutR;
        lpOutL += 0.2 * (oL - lpOutL);
        lpOutR += 0.2 * (oR - lpOutR);
        if (type === 'tilt-warm-to-bright') {
          oL = lpOutL * (1 - p) + hiOut * 0.4;
          oR = lpOutR * (1 - p) + hiOutR * 0.4;
        } else {
          oL += hiOut * p * 0.45;
          oR += hiOutR * p * 0.45;
        }
        break;
      }
      case 'notch-scoop': {
        lpOutL += 0.12 * (oL - lpOutL);
        lpOutR += 0.12 * (oR - lpOutR);
        const scoop = Math.sin(p * Math.PI) * 0.5;
        oL = oL * (1 - scoop) + lpOutL * scoop;
        oR = oR * (1 - scoop) + lpOutR * scoop;
        break;
      }
      case 'delay-throw':
      case 'dub-feedback': {
        const decay = type === 'dub-feedback' ? 0.55 : 0.65;
        const d1 = i >= dThrow ? outTailL[i - dThrow] * decay * (1 - p * 0.6) : 0;
        const d2 = i >= dThrow * 2 ? outTailL[i - dThrow * 2] * (decay * decay) : 0;
        const d1R = i >= dThrow ? outTailR[i - dThrow] * decay * (1 - p * 0.6) : 0;
        const d2R = i >= dThrow * 2 ? outTailR[i - dThrow * 2] * (decay * decay) : 0;
        resL[i] = clampSample(oL * wOut + (d1 + d2) * 0.75 + iL * wIn);
        resR[i] = clampSample(oR * wOut + (d1R + d2R) * 0.75 + iR * wIn);
        continue;
      }
      case 'slapback-echo': {
        const slL = i >= dSlap ? outTailL[i - dSlap] * 0.48 : 0;
        const slR = i >= dSlap ? outTailR[i - dSlap] * 0.48 : 0;
        oL = oL * 0.8 + slL;
        oR = oR * 0.8 + slR;
        break;
      }
      case 'ping-pong-echo': {
        const ppL = i >= dThrow ? outTailR[i - dThrow] * 0.58 : 0;
        const ppR = i >= Math.round(dThrow * 1.5) ? outTailL[i - Math.round(dThrow * 1.5)] * 0.5 : 0;
        resL[i] = clampSample(oL * wOut + ppL + iL * wIn);
        resR[i] = clampSample(oR * wOut + ppR + iR * wIn);
        continue;
      }
      case 'cathedral-wash':
      case 'room-bloom':
      case 'shimmer-tail':
      case 'gated-verb-snap': {
        let revL = 0;
        let revR = 0;
        const wetness = type === 'room-bloom' ? 0.25 : 0.42;
        for (let k = 0; k < dHall.length; k++) {
          const tap = dHall[k];
          if (i >= tap) {
            revL += outTailL[i - tap] * (0.45 / (k + 1));
            revR += outTailR[i - tap] * (0.45 / (k + 1));
          }
        }
        if (type === 'shimmer-tail' && p > 0.15) {
          const shimIdx = (i * 2) % Math.max(1, i);
          revL += (outTailL[shimIdx] ?? 0) * 0.22;
          revR += (outTailR[shimIdx] ?? 0) * 0.22;
        }
        const gateMask = type === 'gated-verb-snap' && p > 0.55 ? 0 : 1;
        resL[i] = clampSample((oL * wOut + revL * wetness * (1 - p * 0.4) * gateMask) + iL * wIn);
        resR[i] = clampSample((oR * wOut + revR * wetness * (1 - p * 0.4) * gateMask) + iR * wIn);
        continue;
      }
      case 'reverse-preverb':
      case 'ghost-pre-echo': {
        const revIdx = Math.max(0, Math.min(n - 1, Math.floor((1 - p) * (n - 1))));
        const preGain = type === 'ghost-pre-echo' ? 0.38 : 0.52;
        const swell = Math.pow(p, 2.2) * (1 - p) * 2.5 * preGain;
        const preL = inHeadL[revIdx] * swell;
        const preR = inHeadR[revIdx] * swell;
        resL[i] = clampSample(oL * wOut + preL + iL * wIn);
        resR[i] = clampSample(oR * wOut + preR + iR * wIn);
        continue;
      }
      case 'tape-stop':
      case 'vinyl-brake': {
        const speed = type === 'vinyl-brake' ? Math.max(0.04, Math.pow(1 - p, 1.8)) : Math.max(0.08, 1 - p * 0.92);
        tapeOutPos += speed;
        oL = sampleLerp(outTailL, tapeOutPos);
        oR = sampleLerp(outTailR, tapeOutPos);
        wOut = Math.max(0, 1 - Math.pow(p, 2.2));
        wIn = p > 0.55 ? (p - 0.55) / 0.45 : 0;
        break;
      }
      case 'tape-start': {
        const speed = 0.25 + 0.75 * Math.pow(p, 0.65);
        tapeInPos += speed;
        iL = sampleLerp(inHeadL, tapeInPos);
        iR = sampleLerp(inHeadR, tapeInPos);
        break;
      }
      case 'vinyl-spinback': {
        if (p < 0.6) {
          const revPos = Math.max(0, Math.floor((n - 1) * (1 - p * 1.5)));
          oL = outTailL[revPos] ?? 0;
          oR = outTailR[revPos] ?? 0;
        } else {
          wOut = 0;
        }
        wIn = p > 0.55 ? (p - 0.55) / 0.45 : 0;
        break;
      }
      case 'pitch-dip':
      case 'wow-flutter-fade': {
        const rate =
          type === 'wow-flutter-fade'
            ? 1 + 0.04 * Math.sin(p * Math.PI * 8)
            : 1 - 0.22 * Math.sin(p * Math.PI);
        tapeOutPos += rate;
        oL = sampleLerp(outTailL, tapeOutPos);
        oR = sampleLerp(outTailR, tapeOutPos);
        break;
      }
      case 'bitcrush-fade': {
        const crushFactor = 1 + Math.floor(Math.sin(p * Math.PI) * 14);
        const stepIdx = Math.floor(i / crushFactor) * crushFactor;
        const levels = Math.max(4, Math.round(64 - Math.sin(p * Math.PI) * 52));
        oL = Math.round((outTailL[stepIdx] ?? 0) * levels) / levels;
        oR = Math.round((outTailR[stepIdx] ?? 0) * levels) / levels;
        break;
      }
      case 'sample-hold-freeze': {
        if (i % holdStep === 0 || i < holdStep) {
          holdL = oL;
          holdR = oR;
        }
        const blendHold = Math.sin(p * Math.PI) * 0.65;
        oL = oL * (1 - blendHold) + holdL * blendHold;
        oR = oR * (1 - blendHold) + holdR * blendHold;
        break;
      }
      case 'cassette-click-fade': {
        if (i < Math.round(0.018 * sampleRate)) {
          const bump = Math.sin((i / sampleRate) * 2 * Math.PI * 110) * Math.exp(-i / 180) * 0.28;
          oL += bump;
          oR += bump;
        }
        break;
      }
      case 'saturation-warmth': {
        const drive = 1 + 3.5 * Math.sin(p * Math.PI);
        oL = Math.tanh(oL * drive) / Math.tanh(drive);
        oR = Math.tanh(oR * drive) / Math.tanh(drive);
        iL = Math.tanh(iL * drive) / Math.tanh(drive);
        iR = Math.tanh(iR * drive) / Math.tanh(drive);
        break;
      }
      case 'pan-left-to-right':
      case 'pan-right-to-left': {
        const flip = type === 'pan-right-to-left';
        const outL = flip ? p : 1 - p;
        const outR = flip ? 1 - p : p;
        resL[i] = clampSample(oL * wOut * outL + iL * wIn * (1 - outL));
        resR[i] = clampSample(oR * wOut * outR + iR * wIn * (1 - outR));
        continue;
      }
      case 'stereo-widen-in':
      case 'stereo-collapse': {
        const midO = (oL + oR) * 0.5;
        const sideO = (oL - oR) * 0.5 * (type === 'stereo-widen-in' ? 1 - p : p);
        const midI = (iL + iR) * 0.5;
        const sideI = (iL - iR) * 0.5 * (type === 'stereo-widen-in' ? p : 1 - p);
        oL = midO + sideO;
        oR = midO - sideO;
        iL = midI + sideI;
        iR = midI - sideI;
        break;
      }
      case 'tremolo-pulse':
      case 'trance-gate': {
        const lfo = Math.sin(p * Math.PI * 10);
        const mod = type === 'trance-gate' ? (lfo > 0 ? 1 : 0.15) : 0.55 + 0.45 * lfo;
        wOut *= mod;
        break;
      }
      case 'noise-whoosh':
      case 'reverse-cymbal-swell': {
        const rawN = deterministicNoise(i);
        const aNoise = type === 'reverse-cymbal-swell' ? 0.55 : 0.12 + 0.4 * Math.sin(p * Math.PI);
        noiseEnv += aNoise * (rawN - noiseEnv);
        const crest = Math.sin(p * Math.PI);
        const whoosh = noiseEnv * crest * 0.18;
        resL[i] = clampSample(oL * wOut + iL * wIn + whoosh);
        resR[i] = clampSample(oR * wOut + iR * wIn + whoosh * 0.92);
        continue;
      }
      case 'sub-boom-impact': {
        const hitStart = Math.floor(n * 0.45);
        let sub = 0;
        if (i >= hitStart) {
          const hp = (i - hitStart) / Math.max(1, n - hitStart);
          boomPhase += (2 * Math.PI * (82 - 48 * hp)) / sampleRate;
          sub = Math.sin(boomPhase) * Math.exp(-hp * 4.5) * 0.34;
        }
        resL[i] = clampSample(oL * wOut + iL * wIn + sub);
        resR[i] = clampSample(oR * wOut + iR * wIn + sub);
        continue;
      }
      case 'whisper-duet': {
        wOut = 0.32 * (1 - p);
        wIn = Math.min(1, p * 1.45);
        break;
      }
    }

    resL[i] = clampSample(oL * wOut + iL * wIn);
    resR[i] = clampSample(oR * wOut + iR * wIn);
  }

  return { left: resL, right: resR };
}
