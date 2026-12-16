import { useMemo, useState } from 'react';
import { GripVertical, Plus, Search, Shapes, Sparkles, Type } from 'lucide-react';
import {
  DND_ELEMENT_MIME,
  SHAPE_ELEMENT_PRESETS,
  TEXT_ELEMENT_PRESETS,
  createEditorElementClip,
} from '../lib/editorElements';
import { getTopVisualTrackId, getNormalizedTracks } from '../lib/videoTimeline';
import { useProjectStore } from '../store/useProjectStore';

type ElementsFilter = 'all' | 'text' | 'shape';

export function ElementsBrowserPanel() {
  const project = useProjectStore((s) => s.project);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const addClip = useProjectStore((s) => s.addClip);
  const setSelectedClipId = useProjectStore((s) => s.setSelectedClipId);
  const setInspectorTab = useProjectStore((s) => s.setInspectorTab);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);

  const [filter, setFilter] = useState<ElementsFilter>('all');
  const [query, setQuery] = useState('');

  const topVisualTrackId = useMemo(
    () => getTopVisualTrackId(getNormalizedTracks(project)),
    [project],
  );

  const q = query.trim().toLowerCase();

  const textPresets = useMemo(
    () =>
      TEXT_ELEMENT_PRESETS.filter(
        (p) =>
          (filter === 'all' || filter === 'text') &&
          (!q ||
            p.name.toLowerCase().includes(q) ||
            p.badge.toLowerCase().includes(q) ||
            p.defaultData.text.toLowerCase().includes(q)),
      ),
    [filter, q],
  );

  const shapePresets = useMemo(
    () =>
      SHAPE_ELEMENT_PRESETS.filter(
        (p) =>
          (filter === 'all' || filter === 'shape') &&
          (!q ||
            p.name.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q) ||
            (p.defaultData.label ?? '').toLowerCase().includes(q)),
      ),
    [filter, q],
  );

  const handleQuickAdd = (kind: 'text' | 'shape', presetId: string, label: string) => {
    const clip = createEditorElementClip({
      kind,
      presetId,
      startSec: playheadSec,
      trackId: topVisualTrackId,
      project,
    });
    addClip(clip);
    setSelectedClipId(clip.id);
    setInspectorTab('inspector');
    setStatusMessage(`Added "${label}" at ${playheadSec.toFixed(1)}s on timeline.`);
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#131316]">
      <div className="shrink-0 p-2.5 border-b border-white/[0.06] space-y-2">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search text, 3D titles & shapes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search text, 3D titles, shapes…"
            className="w-full rounded-lg bg-[#0B0B0D] border border-white/10 pl-8 pr-2.5 py-1.5 text-[11px] text-white placeholder:text-[#71717A] focus:outline-none focus:border-[#FF6B2B]"
          />
        </div>

        <div className="flex items-center gap-1 text-[10px]">
          {(
            [
              ['all', 'All Elements'],
              ['text', 'Text & 3D'],
              ['shape', 'Shapes & UI'],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`px-2 py-0.5 rounded-full font-medium transition-colors ${
                filter === id
                  ? 'bg-[#FF6B2B] text-[#09090B] font-semibold'
                  : 'bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-3 sc-scroll">
        {textPresets.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
              <Type className="w-3 h-3 text-[#FF8C5A]" aria-hidden="true" />
              <span>Text &amp; 3D Animated Titles ({textPresets.length})</span>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {textPresets.map((preset) => (
                <div
                  key={preset.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      DND_ELEMENT_MIME,
                      JSON.stringify({ kind: 'text', presetId: preset.id, name: preset.name }),
                    );
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  title={`Click + or drag "${preset.name}" onto any Visual track`}
                  className="group rounded-xl border border-white/[0.08] bg-[#0B0B0D] hover:border-[#FF6B2B]/65 hover:bg-[#16161B] p-2 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <GripVertical
                      className="w-3 h-3 text-[#52525B] group-hover:text-[#FF8C5A] shrink-0"
                      aria-hidden="true"
                    />
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-xs font-black ${
                        preset.is3D
                          ? 'bg-gradient-to-br from-[#FF6B2B]/35 to-amber-500/25 border border-[#FF8C5A]/50 text-[#FFE58F] shadow-[2px_2px_0_rgba(255,107,43,0.45)]'
                          : 'bg-white/10 text-white'
                      }`}
                    >
                      {preset.is3D ? '3D' : 'T'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-[#F4F4F5] truncate">
                        {preset.name}
                      </p>
                      <span
                        className={`inline-flex items-center gap-1 text-[9.5px] font-mono ${
                          preset.is3D ? 'text-[#FF8C5A]' : 'text-[#71717A]'
                        }`}
                      >
                        {preset.is3D && <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />}
                        {preset.badge}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Add ${preset.name}`}
                    onClick={() => handleQuickAdd('text', preset.id, preset.name)}
                    className="shrink-0 w-6 h-6 rounded-lg bg-white/10 hover:bg-[#FF6B2B] text-white hover:text-[#09090B] flex items-center justify-center transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {shapePresets.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
              <Shapes className="w-3 h-3 text-sky-400" aria-hidden="true" />
              <span>Shapes &amp; Graphic Elements ({shapePresets.length})</span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {shapePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      DND_ELEMENT_MIME,
                      JSON.stringify({ kind: 'shape', presetId: preset.id, name: preset.name }),
                    );
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => handleQuickAdd('shape', preset.id, preset.name)}
                  title={`Click or drag "${preset.name}" onto any Visual track`}
                  className="group rounded-xl border border-white/[0.08] bg-[#0B0B0D] hover:border-sky-400/65 hover:bg-[#16161B] p-2 text-left flex flex-col gap-1.5 transition-colors cursor-grab active:cursor-grabbing"
                >
                  <div className="flex items-center justify-between w-full">
                    <span
                      className="w-6 h-6 rounded-md flex items-center justify-center border border-white/15"
                      style={{
                        backgroundColor: preset.defaultData.fillOpacity > 0.1
                          ? `${preset.defaultData.fillColor}44`
                          : 'transparent',
                        borderColor: preset.defaultData.strokeColor,
                      }}
                    >
                      <Shapes className="w-3 h-3 text-sky-300" aria-hidden="true" />
                    </span>
                    <Plus
                      className="w-3 h-3 text-[#71717A] group-hover:text-sky-300"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-[10.5px] font-medium text-[#E4E4E7] truncate w-full">
                    {preset.name}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        {textPresets.length === 0 && shapePresets.length === 0 && (
          <p className="text-center text-[11px] text-[#71717A] py-6">
            No matching elements found.
          </p>
        )}
      </div>
    </div>
  );
}
