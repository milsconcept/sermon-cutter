import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { AudioEffectSpec, AudioStep, VisualEffectSpec, VisualLayer } from '../types/effect';
import { drawVisualEffect } from '../render/effects/visualEffects';
import { mixTimelineAudioTracksToPcm } from '../export/multiTrackAudio';
import { applyAudioEffects } from '../lib/audioEffects';
import { loadMediaBlob } from '../lib/storage';
import { useProjectStore } from '../store/useProjectStore';

/** A simple stand-in "service" picture to show visual effects on (flat shapes, no gradients). */
function drawSampleScene(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#2B3242';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#3B4458';
  ctx.fillRect(0, h * 0.7, w, h * 0.3);
  // Stage light panels
  ctx.fillStyle = '#C98B4A';
  ctx.fillRect(w * 0.08, h * 0.12, w * 0.16, h * 0.5);
  ctx.fillStyle = '#5B7FB8';
  ctx.fillRect(w * 0.76, h * 0.12, w * 0.16, h * 0.5);
  // Preacher
  ctx.fillStyle = '#1A1D26';
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.36, h * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(w * 0.4, h * 0.47, w * 0.2, h * 0.53, [h * 0.08, h * 0.08, 0, 0]);
  ctx.fill();
  // Pulpit
  ctx.fillStyle = '#8A6A4C';
  ctx.fillRect(w * 0.42, h * 0.66, w * 0.16, h * 0.34);
}

/**
 * Thumbnail of a visual effect on the sample scene. Animates while hovered (or always with
 * `animate`), otherwise shows a still frame.
 */
export function EffectThumb({
  spec,
  width = 240,
  animate = false,
  className = '',
}: {
  spec: VisualEffectSpec;
  width?: number;
  animate?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState(false);
  const height = Math.round((width * 9) / 16);
  const playing = animate || hover;
  const flashOnly = spec.layers.every((l: VisualLayer) => l.type === 'flash');

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const draw = (t: number) => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      drawSampleScene(ctx, width, height);
      ctx.restore();
      try {
        drawVisualEffect(ctx, spec, 1, t, flashOnly ? 2 : 30, width, height);
      } catch (err) {
        console.warn('[SermonCutter] effect preview failed', err);
      }
    };
    if (!playing) {
      draw(flashOnly ? 0.12 : 1.5);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      const t = (performance.now() - t0) / 1000;
      draw(flashOnly ? t % 1.6 : 1.5 + t);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [spec, width, height, playing, flashOnly]);

  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={`block w-full aspect-video rounded-lg bg-[#0B0B0D] ${className}`}
    />
  );
}

const STEP_LABEL: Record<AudioStep['type'], string> = {
  filter: 'EQ',
  compressor: 'Compressor',
  reverb: 'Reverb',
  echo: 'Echo',
  distortion: 'Drive',
  gain: 'Volume',
  tremolo: 'Tremolo',
  bitcrush: 'Lo-fi',
  stereo: 'Stereo',
};

/** Short list of what an audio effect does, e.g. "EQ · Compressor". */
export function audioChainSummary(spec: AudioEffectSpec): string {
  return [...new Set(spec.chain.map((s) => STEP_LABEL[s.type]))].join(' · ');
}

const LAYER_LABEL: Record<VisualLayer['type'], string> = {
  grain: 'Grain',
  vignette: 'Vignette',
  tint: 'Tint',
  grade: 'Colour grade',
  particles: 'Particles',
  lightLeak: 'Light leak',
  letterbox: 'Bars',
  scanlines: 'Scanlines',
  flash: 'Flash',
  bloom: 'Glow',
  blur: 'Soft focus',
  glitch: 'Glitch',
};

export function visualLayerSummary(spec: VisualEffectSpec): string {
  return [...new Set(spec.layers.map((l) => LAYER_LABEL[l.type]))].join(' · ');
}

// ── Listening to an audio effect on the sermon ────────────────────────────────

let current: { ctx: AudioContext; src: AudioBufferSourceNode; owner: symbol } | null = null;

function stopListening() {
  if (!current) return;
  try {
    current.src.stop();
  } catch {
    // already stopped
  }
  void current.ctx.close().catch(() => undefined);
  current = null;
}

/**
 * Button that plays ~6 seconds of the sermon from the playhead with the effect applied.
 */
export function ListenButton({ spec, intensity = 1, compact = false }: { spec: AudioEffectSpec; intensity?: number; compact?: boolean }) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [error, setError] = useState('');
  const owner = useRef(Symbol('listen'));

  useEffect(
    () => () => {
      if (current?.owner === owner.current) stopListening();
    },
    [],
  );

  const listen = async () => {
    if (state === 'playing' || state === 'loading') {
      if (current?.owner === owner.current) stopListening();
      setState('idle');
      return;
    }
    stopListening();
    setError('');
    setState('loading');
    try {
      const st = useProjectStore.getState();
      const project = st.project;
      if (!(project.mediaClips ?? []).length) throw new Error('Add the sermon audio first.');
      const start = Math.max(0, st.playheadSec);
      const end = start + 6;
      // Mix without the project's own effects, then apply only this one
      const dryProject = { ...project, clips: project.clips.filter((c) => c.payload.type !== 'effect') };
      const sr = 44100;
      const mixed = await mixTimelineAudioTracksToPcm(dryProject, start, end, sr, async (mediaId) => {
        const item = project.mediaLibrary?.find((m) => m.id === mediaId);
        const ref = item?.audioBlobRef || item?.blobRef;
        if (ref) {
          const rec = await loadMediaBlob(ref);
          if (rec) return rec.blob;
        }
        return useProjectStore.getState().audioBlob ?? null;
      });
      const clip = { start, end } as Parameters<typeof applyAudioEffects>[0][number]['clip'];
      applyAudioEffects(
        [{ clip, data: { spec, intensity, fadeInSec: 0.05, fadeOutSec: 0.3 } }],
        mixed.left,
        mixed.right,
        start,
        sr,
      );
      const ctx = new AudioContext();
      const buf = ctx.createBuffer(2, mixed.left.length, sr);
      buf.copyToChannel(mixed.left as Float32Array<ArrayBuffer>, 0);
      buf.copyToChannel(mixed.right as Float32Array<ArrayBuffer>, 1);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => {
        if (current?.src === src) stopListening();
        setState('idle');
      };
      current = { ctx, src, owner: owner.current };
      src.start();
      setState('playing');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not play a preview.');
      setState('idle');
    }
  };

  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        onClick={() => void listen()}
        title="Play 6 seconds of the sermon from the playhead with this effect"
        className={`inline-flex items-center gap-1 rounded-md bg-white/10 hover:bg-sky-400 hover:text-[#09090B] text-[#E4E4E7] font-medium transition-colors ${
          compact ? 'px-1.5 py-0.5 text-[9.5px]' : 'px-2 py-1 text-[11px]'
        }`}
      >
        {state === 'playing' ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
        {state === 'loading' ? 'Loading…' : state === 'playing' ? 'Stop' : 'Listen'}
      </button>
      {error && <span className="text-[10px] text-[#ff9b7a] mt-0.5">{error}</span>}
    </span>
  );
}
