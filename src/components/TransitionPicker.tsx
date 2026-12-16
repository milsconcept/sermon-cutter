import { useMemo, useState } from 'react';
import { AudioLines, Film, Search, X } from 'lucide-react';
import type { AudioTransitionType, SegmentTransitionType } from '../types/project';
import { VIDEO_TRANSITION_CATALOG } from '../render/transitions';
import { AUDIO_TRANSITION_CATALOG } from '../render/audioTransitions';

interface TransitionPickerProps {
  kind: 'video' | 'audio';
  value: string;
  durationSec: number;
  onChangeType: (nextType: string) => void;
  onChangeDuration: (nextSec: number) => void;
}

export function TransitionPicker({
  kind,
  value,
  durationSec,
  onChangeType,
  onChangeDuration,
}: TransitionPickerProps) {
  const [browserOpen, setBrowserOpen] = useState(false);
  const [query, setQuery] = useState('');

  const catalog: Array<{ id: string; label: string; category: string; description: string }> =
    kind === 'video' ? VIDEO_TRANSITION_CATALOG : AUDIO_TRANSITION_CATALOG;
  const categories = useMemo(() => {
    const groups = new Map<string, Array<{ id: string; label: string; category: string; description: string }>>();
    for (const item of catalog) {
      const list = groups.get(item.category) ?? [];
      list.push(item);
      groups.set(item.category, list);
    }
    return Array.from(groups.entries());
  }, [catalog]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q),
    );
  }, [catalog, query]);

  const currentItem = catalog.find((c) => c.id === value) ?? catalog[0];

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-[1fr_72px] gap-1.5 items-center">
        <select
          aria-label={kind === 'video' ? 'Video transition type' : 'Audio transition type'}
          value={value}
          onChange={(e) =>
            onChangeType(
              e.target.value as SegmentTransitionType | AudioTransitionType,
            )
          }
          className="rounded-lg bg-[#16161A] border border-white/15 px-2 py-1 text-xs text-[#F4F4F5]"
        >
          {categories.map(([cat, items]) => (
            <optgroup key={cat} label={`${cat} (${items.length})`}>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        <input
          type="number"
          aria-label={kind === 'video' ? 'Video transition duration' : 'Audio transition duration'}
          min="0.05"
          max="2.5"
          step="0.05"
          value={Number(durationSec.toFixed(2))}
          onChange={(e) =>
            onChangeDuration(Math.max(0.05, Math.min(2.5, Number(e.target.value) || 0.35)))
          }
          className="rounded-lg bg-[#16161A] border border-white/15 px-2 py-1 font-mono text-xs text-[#F4F4F5]"
        />
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] text-[#A1A1AA]">
        <span className="truncate">{currentItem?.description}</span>
        <button
          type="button"
          onClick={() => setBrowserOpen((v) => !v)}
          className="inline-flex items-center gap-1 text-[#FF8C5A] hover:underline shrink-0 font-medium"
        >
          {kind === 'video' ? (
            <Film className="w-3 h-3" aria-hidden="true" />
          ) : (
            <AudioLines className="w-3 h-3" aria-hidden="true" />
          )}
          Browse {catalog.length}
        </button>
      </div>

      {browserOpen && (
        <div className="rounded-xl border border-[#FF6B2B]/40 bg-[#0B0B0D] p-2 space-y-2 shadow-xl">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search
                className="w-3 h-3 text-[#71717A] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter ${catalog.length} ${kind} transitions…`}
                className="w-full rounded-lg bg-[#16161A] border border-white/15 pl-7 pr-2 py-1 text-[11px] text-white"
              />
            </div>
            <button
              type="button"
              onClick={() => setBrowserOpen(false)}
              className="p-1 rounded hover:bg-white/10 text-[#A1A1AA]"
              aria-label="Close transition browser"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="max-h-48 overflow-y-auto space-y-1 sc-scroll pr-1">
            {filtered.map((item, idx) => {
              const active = item.id === value;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onChangeType(item.id);
                    setBrowserOpen(false);
                  }}
                  className={`w-full text-left rounded-lg px-2 py-1.5 transition-colors border ${
                    active
                      ? 'border-[#FF6B2B] bg-[#FF6B2B]/20 text-white'
                      : 'border-transparent hover:bg-white/5 text-[#D4D4D8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
                    <span>
                      <span className="font-mono text-[9px] text-[#71717A] mr-1">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      {item.label}
                    </span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/10 text-[#A1A1AA]">
                      {item.category}
                    </span>
                  </div>
                  <p className="text-[10px] text-[#71717A] mt-0.5">{item.description}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
