import { useMemo, useState } from 'react';
import { AudioLines, Film, GripVertical, Search } from 'lucide-react';
import type { AudioTransitionType, SegmentTransitionType } from '../types/project';
import { AUDIO_TRANSITION_CATALOG } from '../render/audioTransitions';
import { VIDEO_TRANSITION_CATALOG } from '../render/transitions';
import { useProjectStore } from '../store/useProjectStore';

export const DND_TRANSITION_MIME = 'application/x-sermoncutter-transition';

export function TransitionsBrowserPanel() {
  const project = useProjectStore((s) => s.project);
  const selectedMediaClipId = useProjectStore((s) => s.selectedMediaClipId);
  const updateMediaClip = useProjectStore((s) => s.updateMediaClip);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);

  const [kind, setKind] = useState<'video' | 'audio'>('video');
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [defaultDuration, setDefaultDuration] = useState(0.45);

  const selectedMedia =
    (project.mediaClips ?? []).find((m) => m.id === selectedMediaClipId) ?? null;

  const catalog: Array<{ id: string; label: string; category: string; description: string }> =
    kind === 'video' ? VIDEO_TRANSITION_CATALOG : AUDIO_TRANSITION_CATALOG;

  const categories = useMemo(
    () => Array.from(new Set(catalog.map((c) => c.category))),
    [catalog],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [catalog, category, query]);

  const applyToSelected = (itemId: string, label: string, edge: 'in' | 'out') => {
    if (!selectedMedia) {
      setStatusMessage(
        'Drag a transition onto a clip edge or cut seam on the timeline (or select a clip first).',
      );
      return;
    }
    if (kind === 'video' && selectedMedia.kind === 'audio') {
      setStatusMessage('Select a Visual clip (or drag onto a Visual track) for video transitions.');
      return;
    }
    if (kind === 'audio' && selectedMedia.kind !== 'audio') {
      setStatusMessage('Select an Audio clip (or drag onto an Audio track) for audio transitions.');
      return;
    }

    if (kind === 'video') {
      const payload = { type: itemId as SegmentTransitionType, durationSec: defaultDuration };
      updateMediaClip(
        selectedMedia.id,
        edge === 'in' ? { transitionIn: payload } : { transitionOut: payload },
      );
    } else {
      const payload = { type: itemId as AudioTransitionType, durationSec: defaultDuration };
      updateMediaClip(
        selectedMedia.id,
        edge === 'in' ? { audioTransitionIn: payload } : { audioTransitionOut: payload },
      );
    }
    setStatusMessage(
      `Applied "${label}" (${edge.toUpperCase()}) to "${selectedMedia.name}".`,
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 p-2.5 border-b border-white/[0.06] space-y-2">
        <div className="grid grid-cols-2 rounded-lg bg-[#0B0B0D] border border-white/[0.07] p-0.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => {
              setKind('video');
              setCategory('all');
            }}
            className={`inline-flex items-center justify-center gap-1 rounded-md py-1 transition-colors ${
              kind === 'video'
                ? 'bg-[#FF6B2B] text-[#09090B] font-semibold'
                : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            <Film className="w-3 h-3" aria-hidden="true" />
            Video (50)
          </button>
          <button
            type="button"
            onClick={() => {
              setKind('audio');
              setCategory('all');
            }}
            className={`inline-flex items-center justify-center gap-1 rounded-md py-1 transition-colors ${
              kind === 'audio'
                ? 'bg-sky-400 text-[#09090B] font-semibold'
                : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            <AudioLines className="w-3 h-3" aria-hidden="true" />
            Audio (50)
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search
              className="w-3 h-3 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${kind} transitions…`}
              className="w-full rounded-full bg-[#0B0B0D] border border-white/[0.08] pl-7 pr-2.5 py-1 text-[11px] text-white placeholder:text-[#71717A]"
            />
          </div>
          <label className="flex items-center gap-1 text-[10px] text-[#A1A1AA] shrink-0">
            <span>Dur</span>
            <input
              type="number"
              min="0.1"
              max="2.5"
              step="0.05"
              value={defaultDuration}
              onChange={(e) =>
                setDefaultDuration(Math.max(0.1, Math.min(2.5, Number(e.target.value) || 0.45)))
              }
              className="w-12 rounded bg-[#0B0B0D] border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-1 text-[10px]">
          <button
            type="button"
            onClick={() => setCategory('all')}
            className={`px-2 py-0.5 rounded-full ${
              category === 'all'
                ? 'bg-white text-[#09090B] font-semibold'
                : 'bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
            }`}
          >
            All
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-2 py-0.5 rounded-full ${
                category === cat
                  ? 'bg-white text-[#09090B] font-semibold'
                  : 'bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <p className="text-[10px] text-[#71717A]">
          Drag any transition onto the start, end, or seam between clips on the timeline.
        </p>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5 sc-scroll">
        {filtered.map((item) => (
          <div
            key={item.id}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(
                DND_TRANSITION_MIME,
                JSON.stringify({
                  kind,
                  type: item.id,
                  label: item.label,
                  durationSec: defaultDuration,
                }),
              );
              e.dataTransfer.effectAllowed = 'copy';
            }}
            className="group rounded-xl border border-white/[0.08] bg-[#0B0B0D] hover:border-[#FF6B2B]/65 p-2 space-y-1 cursor-grab active:cursor-grabbing transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#F4F4F5] min-w-0 truncate">
                <GripVertical
                  className="w-3 h-3 text-[#71717A] group-hover:text-[#FF8C5A] shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              <span
                className={`text-[9px] px-1.5 py-0.5 rounded shrink-0 ${
                  kind === 'video'
                    ? 'bg-[#FF6B2B]/15 text-[#FF8C5A]'
                    : 'bg-sky-500/15 text-sky-300'
                }`}
              >
                {item.category}
              </span>
            </div>
            <p className="text-[10px] text-[#71717A] pl-4">{item.description}</p>
            {selectedMedia &&
              ((kind === 'video' && selectedMedia.kind !== 'audio') ||
                (kind === 'audio' && selectedMedia.kind === 'audio')) && (
                <div className="flex gap-1 pl-4 pt-0.5">
                  <button
                    type="button"
                    onClick={() => applyToSelected(item.id, item.label, 'in')}
                    className="rounded bg-white/10 hover:bg-[#FF6B2B] hover:text-[#09090B] px-2 py-0.5 text-[9px] font-medium transition-colors"
                  >
                    + Apply In / Seam
                  </button>
                  <button
                    type="button"
                    onClick={() => applyToSelected(item.id, item.label, 'out')}
                    className="rounded bg-white/10 hover:bg-[#FF6B2B] hover:text-[#09090B] px-2 py-0.5 text-[9px] font-medium transition-colors"
                  >
                    + Apply Out
                  </button>
                </div>
              )}
          </div>
        ))}
      </div>
    </div>
  );
}
