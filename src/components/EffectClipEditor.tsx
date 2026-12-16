import { AudioLines, Film } from 'lucide-react';
import type { EffectPayload } from '../types/effect';
import { formatTimecode, parseTimecodeInput } from '../lib/timeMap';
import { EffectThumb, ListenButton, audioChainSummary, visualLayerSummary } from './EffectPreview';

const labelCls = 'text-[#A1A1AA] text-[11px]';
const inputCls =
  'w-full rounded-lg bg-[#0B0B0D] border border-white/10 px-2 py-1.5 text-xs text-[#F4F4F5] font-mono focus:outline-none focus:border-[#FF6B2B]';

/** Inspector for an effect clip: strength, fades and timing. */
export function EffectClipEditor({
  data,
  start,
  end,
  onChange,
  onRetime,
}: {
  data: EffectPayload;
  start: number;
  end: number;
  onChange: (next: EffectPayload) => void;
  onRetime: (start: number, end: number) => void;
}) {
  const { spec } = data;
  const dur = Math.max(0.1, end - start);
  const maxFade = Math.max(0, Math.min(5, dur / 2));
  return (
    <div className="space-y-4 text-xs">
      <div className="flex items-start gap-2.5">
        <span
          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
            spec.kind === 'visual' ? 'bg-[#FF6B2B]/15 text-[#FF8C5A]' : 'bg-sky-500/15 text-sky-300'
          }`}
        >
          {spec.kind === 'visual' ? <Film className="w-4 h-4" /> : <AudioLines className="w-4 h-4" />}
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-[#F4F4F5] truncate">{spec.name}</p>
          <p className="text-[11px] text-[#A1A1AA]">
            {spec.kind === 'visual' ? `Visual effect · ${visualLayerSummary(spec)}` : `Audio effect · ${audioChainSummary(spec)}`}
          </p>
        </div>
      </div>

      {spec.kind === 'visual' ? (
        <EffectThumb spec={spec} width={320} className="border border-white/10" />
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0B0B0D] p-2.5">
          <ListenButton spec={spec} intensity={data.intensity} />
          <span className="text-[11px] text-[#71717A]">6 seconds from the playhead, at this strength.</span>
        </div>
      )}

      <p className="text-[11px] text-[#71717A] leading-relaxed">
        {spec.kind === 'visual'
          ? 'Changes everything on its track and the tracks below it. Move it to a lower track to keep titles and captions untouched.'
          : 'Changes the sound of the whole mix while the clip lasts.'}
      </p>

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className={labelCls}>Strength</span>
          <span className="font-mono text-[11px] text-[#D4D4D8]">{Math.round(data.intensity * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={data.intensity}
          onChange={(e) => onChange({ ...data, intensity: Number(e.target.value) })}
          className="w-full accent-[#FF6B2B]"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={labelCls}>Ease in (s)</span>
          <input
            type="number"
            min={0}
            max={maxFade}
            step={0.05}
            value={data.fadeInSec}
            onChange={(e) => onChange({ ...data, fadeInSec: Math.max(0, Math.min(maxFade, Number(e.target.value) || 0)) })}
            className={inputCls}
          />
        </label>
        <label className="space-y-1">
          <span className={labelCls}>Ease out (s)</span>
          <input
            type="number"
            min={0}
            max={maxFade}
            step={0.05}
            value={data.fadeOutSec}
            onChange={(e) => onChange({ ...data, fadeOutSec: Math.max(0, Math.min(maxFade, Number(e.target.value) || 0)) })}
            className={inputCls}
          />
        </label>
        <label className="space-y-1">
          <span className={labelCls}>Start</span>
          <input
            key={`s-${start}`}
            defaultValue={formatTimecode(start, true)}
            onBlur={(e) => {
              const v = parseTimecodeInput(e.target.value);
              if (v !== null && v < end - 0.2) onRetime(v, end);
              else e.target.value = formatTimecode(start, true);
            }}
            className={inputCls}
          />
        </label>
        <label className="space-y-1">
          <span className={labelCls}>End</span>
          <input
            key={`e-${end}`}
            defaultValue={formatTimecode(end, true)}
            onBlur={(e) => {
              const v = parseTimecodeInput(e.target.value);
              if (v !== null && v > start + 0.2) onRetime(start, v);
              else e.target.value = formatTimecode(end, true);
            }}
            className={inputCls}
          />
        </label>
      </div>
    </div>
  );
}
