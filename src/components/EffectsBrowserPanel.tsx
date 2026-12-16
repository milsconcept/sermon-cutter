import { useMemo, useState, useSyncExternalStore } from 'react';
import { AudioLines, Film, Plus, Search, Trash2, Wand2 } from 'lucide-react';
import type { EffectSpec } from '../types/effect';
import {
  BUILTIN_AUDIO_EFFECTS,
  BUILTIN_VISUAL_EFFECTS,
  createEffectClip,
  effectLibraryVersion,
  loadEffectLibrary,
  removeFromEffectLibrary,
  subscribeEffectLibrary,
} from '../lib/effects';
import { DND_ELEMENT_MIME } from '../lib/editorElements';
import { getNormalizedTracks, getTopVisualTrackId } from '../lib/videoTimeline';
import { useProjectStore } from '../store/useProjectStore';
import { EffectImportDialog } from './EffectImportDialog';
import { EffectThumb, ListenButton, audioChainSummary } from './EffectPreview';

export function useEffectLibrary(): EffectSpec[] {
  const v = useSyncExternalStore(subscribeEffectLibrary, effectLibraryVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => loadEffectLibrary(), [v]);
}

export function EffectsBrowserPanel() {
  const project = useProjectStore((s) => s.project);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const addClip = useProjectStore((s) => s.addClip);
  const setSelectedClipId = useProjectStore((s) => s.setSelectedClipId);
  const setInspectorTab = useProjectStore((s) => s.setInspectorTab);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);

  const [kind, setKind] = useState<'visual' | 'audio'>('visual');
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [importing, setImporting] = useState(false);
  const library = useEffectLibrary();

  const all = useMemo(
    () => [
      ...library.filter((e) => e.kind === kind).map((e) => ({ spec: e, custom: true })),
      ...(kind === 'visual' ? BUILTIN_VISUAL_EFFECTS : BUILTIN_AUDIO_EFFECTS).map((e) => ({ spec: e as EffectSpec, custom: false })),
    ],
    [library, kind],
  );
  const categories = useMemo(
    () => Array.from(new Set(all.map(({ spec, custom }) => (custom ? 'Mine' : spec.category ?? 'Other')))),
    [all],
  );
  const q = query.trim().toLowerCase();
  const shown = all.filter(({ spec, custom }) => {
    const cat = custom ? 'Mine' : spec.category ?? 'Other';
    if (category !== 'all' && cat !== category) return false;
    if (!q) return true;
    return `${spec.name} ${spec.description ?? ''} ${spec.category ?? ''}`.toLowerCase().includes(q);
  });

  const add = (spec: EffectSpec) => {
    const trackId = getTopVisualTrackId(getNormalizedTracks(project));
    const clip = createEffectClip({ spec, startSec: playheadSec, trackId });
    addClip(clip);
    setSelectedClipId(clip.id);
    setInspectorTab('inspector');
    setStatusMessage(
      spec.kind === 'audio'
        ? `Added "${spec.name}" at ${playheadSec.toFixed(1)}s. It changes the sound for as long as the clip lasts.`
        : `Added "${spec.name}" at ${playheadSec.toFixed(1)}s. It changes everything on its track and the tracks below.`,
    );
  };

  const tab = (value: 'visual' | 'audio', label: string, Icon: typeof Film, active: string) => (
    <button
      type="button"
      onClick={() => {
        setKind(value);
        setCategory('all');
      }}
      className={`inline-flex items-center justify-center gap-1 rounded-md py-1 transition-colors ${
        kind === value ? `${active} text-[#09090B] font-semibold` : 'text-[#A1A1AA] hover:text-white'
      }`}
    >
      <Icon className="w-3 h-3" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#131316]">
      <EffectImportDialog open={importing} onClose={() => setImporting(false)} initialKind={kind} onAdd={add} />
      <div className="shrink-0 p-2.5 border-b border-white/[0.06] space-y-2">
        <div className="grid grid-cols-2 rounded-lg bg-[#0B0B0D] border border-white/[0.07] p-0.5 text-[11px] font-medium">
          {tab('visual', 'Visual', Film, 'bg-[#FF6B2B]')}
          {tab('audio', 'Audio', AudioLines, 'bg-sky-400')}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search
              className="w-3 h-3 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label={`Search ${kind} effects`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${kind} effects…`}
              className="w-full rounded-full bg-[#0B0B0D] border border-white/[0.08] pl-7 pr-2.5 py-1 text-[11px] text-white placeholder:text-[#71717A] focus:outline-none focus:border-[#FF6B2B]"
            />
          </div>
          <button
            type="button"
            onClick={() => setImporting(true)}
            title="Make an effect with AI and import it"
            className="shrink-0 inline-flex items-center gap-1 rounded-full bg-[#1F1F24] hover:bg-[#FF6B2B] hover:text-[#09090B] text-[#E4E4E7] px-2.5 py-1 text-[10.5px] font-medium transition-colors"
          >
            <Wand2 className="w-3 h-3" aria-hidden="true" />
            Import
          </button>
        </div>

        <div className="flex flex-wrap gap-1 text-[10px]">
          {['all', ...categories].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-2 py-0.5 rounded-full ${
                category === cat ? 'bg-white text-[#09090B] font-semibold' : 'bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
              }`}
            >
              {cat === 'all' ? 'All' : cat}
            </button>
          ))}
        </div>

        <p className="text-[10px] text-[#71717A]">
          {kind === 'visual'
            ? 'Click + to add at the playhead, or drag onto a Visual track. A visual effect changes its track and every track below it.'
            : 'Click + to add at the playhead. An audio effect changes the sermon sound for as long as the clip lasts.'}
        </p>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2 sc-scroll">
        {shown.length === 0 && <p className="text-center text-[11px] text-[#71717A] py-6">No matching effects.</p>}
        <div className={kind === 'visual' ? 'grid grid-cols-2 gap-1.5' : 'space-y-1.5'}>
          {shown.map(({ spec, custom }) => (
            <div
              key={`${custom ? 'mine' : 'builtin'}-${spec.id}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DND_ELEMENT_MIME, JSON.stringify({ kind: 'effect', spec, name: spec.name }));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              title={spec.description}
              className={`group rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-1.5 cursor-grab active:cursor-grabbing transition-colors ${
                kind === 'visual' ? 'hover:border-[#FF6B2B]/65' : 'hover:border-sky-400/65'
              }`}
            >
              {spec.kind === 'visual' && (
                <div className="relative">
                  <EffectThumb spec={spec} width={240} />
                  <div className="absolute top-1 right-1 flex gap-1">
                    {custom && (
                      <button
                        type="button"
                        aria-label={`Remove ${spec.name} from my effects`}
                        title="Remove from my effects"
                        onClick={() => removeFromEffectLibrary(spec.id)}
                        className="w-6 h-6 rounded-md bg-black/60 backdrop-blur text-[#D4D4D8] hover:text-[#ff9b7a] flex items-center justify-center"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Add ${spec.name}`}
                      title="Add at the playhead"
                      onClick={() => add(spec)}
                      className="w-6 h-6 rounded-md bg-black/60 backdrop-blur text-white hover:bg-[#FF6B2B] hover:text-[#09090B] flex items-center justify-center transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
              {spec.kind === 'visual' ? (
                <p className="mt-1.5 px-0.5 flex items-center gap-1 text-[11px] font-semibold text-[#F4F4F5] min-w-0" title={spec.description}>
                  <span className="truncate">{spec.name}</span>
                  {custom && (
                    <span className="shrink-0 rounded bg-[#FF6B2B]/15 text-[#FF8C5A] px-1 text-[8.5px] font-semibold">MINE</span>
                  )}
                </p>
              ) : (
              <div className="flex items-center gap-1.5">
                {spec.kind === 'audio' && (
                  <span className="w-7 h-7 rounded-lg bg-sky-500/15 text-sky-300 flex items-center justify-center shrink-0">
                    <AudioLines className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                )}
                <div className="min-w-0 flex-1" title={spec.description}>
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-[#F4F4F5] min-w-0">
                    <span className="truncate">{spec.name}</span>
                    {custom && (
                      <span className="shrink-0 rounded bg-sky-500/15 text-sky-300 px-1 text-[8.5px] font-semibold">MINE</span>
                    )}
                  </p>
                  <p className="text-[10px] text-[#71717A] truncate">{spec.description ?? audioChainSummary(spec)}</p>
                </div>
                <ListenButton spec={spec} compact />
                {custom && (
                  <button
                    type="button"
                    aria-label={`Remove ${spec.name} from my effects`}
                    title="Remove from my effects"
                    onClick={() => removeFromEffectLibrary(spec.id)}
                    className="shrink-0 w-6 h-6 rounded-lg text-[#71717A] hover:text-[#ff9b7a] hover:bg-white/10 flex items-center justify-center"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Add ${spec.name}`}
                  onClick={() => add(spec)}
                  className="shrink-0 w-6 h-6 rounded-lg bg-white/10 hover:bg-[#FF6B2B] text-white hover:text-[#09090B] flex items-center justify-center transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
