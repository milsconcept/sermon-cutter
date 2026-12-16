import type { ReactNode } from 'react';
import { Check, Crosshair, Eye, EyeOff, ListPlus, Trash2, Wand2 } from 'lucide-react';
import type {
  CardTextField,
  NowMinisteringPayload,
  PointsPayload,
  Project,
  SermonPoint,
  SpeakerPhotoMode,
  TitlePayload,
} from '../types/project';
import { getDesignDefaults, projectHasVideo } from '../render/overlayDesign';
import { OverlayDesignEditor } from './OverlayDesignControls';
import { detectSermonPoints } from '../lib/points';
import { formatTimecode } from '../lib/timeMap';

const inputCls = 'w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1.5 text-xs';
const labelCls = 'text-[#989ab0]';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

/**
 * A card text field with an eye toggle: hidden fields are left off the card in every theme.
 * `placeholder` shows what's used when the box is left empty.
 */
function CardTextInput({
  label,
  value,
  placeholder,
  hidden,
  onText,
  onToggle,
}: {
  label: string;
  value: string;
  placeholder?: string;
  hidden?: boolean;
  onText: (v: string) => void;
  /** Omit for fields that can't be hidden. */
  onToggle?: () => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className={labelCls}>{label}</span>
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-pressed={!hidden}
            aria-label={hidden ? `Show ${label} on the card` : `Hide ${label} from the card`}
            title={hidden ? 'Hidden on the card — click to show' : 'Shown on the card — click to hide'}
            className={`rounded p-0.5 ${hidden ? 'text-[#FF8C5A]' : 'text-[#8b8ea3] hover:text-white'}`}
          >
            {hidden ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        )}
      </div>
      <input
        type="text"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        disabled={hidden}
        onChange={(e) => onText(e.target.value)}
        className={`${inputCls} ${hidden ? 'opacity-40 line-through' : ''}`}
      />
    </div>
  );
}

/** Flips one field in a hiddenFields list (undefined when nothing is hidden). */
export function toggleHiddenField(list: CardTextField[] | undefined, field: CardTextField): CardTextField[] | undefined {
  const set = new Set(list ?? []);
  if (set.has(field)) set.delete(field);
  else set.add(field);
  return set.size ? [...set] : undefined;
}

// ── Title ─────────────────────────────────────────────────────────────────────

export function TitleClipEditor({
  data,
  project,
  onChange,
  applyAll,
}: {
  data: TitlePayload;
  project: Project;
  onChange: (next: TitlePayload) => void;
  applyAll: ReactNode;
}) {
  const patch = (p: Partial<TitlePayload>) => onChange({ ...data, ...p });
  const hidden = new Set(data.hiddenFields ?? []);
  const toggle = (f: CardTextField) => () => patch({ hiddenFields: toggleHiddenField(data.hiddenFields, f) });
  return (
    <div className="space-y-3">
      <CardTextInput label="Title" value={data.title} onText={(v) => patch({ title: v })} />
      <CardTextInput
        label="Subtitle"
        value={data.subtitle}
        hidden={hidden.has('subtitle')}
        onText={(v) => patch({ subtitle: v })}
        onToggle={toggle('subtitle')}
      />
      <div className="grid grid-cols-2 gap-2">
        <CardTextInput
          label="Church name"
          value={data.churchName}
          placeholder={project.meta?.brand?.churchName || 'Project church'}
          hidden={hidden.has('church')}
          onText={(v) => patch({ churchName: v })}
          onToggle={toggle('church')}
        />
        <CardTextInput
          label="Speaker"
          value={data.speakerName ?? ''}
          placeholder={project.meta?.speakerName || 'Project speaker'}
          hidden={hidden.has('speaker')}
          onText={(v) => patch({ speakerName: v || undefined })}
          onToggle={toggle('speaker')}
        />
      </div>
      <CardTextInput
        label="Details (time · date · anything)"
        value={data.details ?? ''}
        placeholder="Sunday Service · 10 AM"
        hidden={hidden.has('details')}
        onText={(v) => patch({ details: v || undefined })}
        onToggle={toggle('details')}
      />
      <p className="text-[10px] text-[#8b8ea3] leading-snug">
        Every theme uses these fields. Leave one empty or click its eye to take it off the card.
      </p>
      {applyAll}
      <OverlayDesignEditor
        family="title"
        mode="clip"
        locked={Boolean(data.designLocked)}
        defaults={getDesignDefaults('title', project.settings, projectHasVideo(project))}
        override={data.design}
        layout={data.variant === 'intro-full' ? 'fullscreen' : 'lower-third'}
        layoutAlwaysSet
        onLayoutChange={(layout) => patch({ variant: layout === 'lower-third' ? 'lower-third' : 'intro-full' })}
        onChange={(design) => patch({ design })}
        mediaLibrary={project.mediaLibrary ?? []}
      />
    </div>
  );
}

// ── Now ministering ───────────────────────────────────────────────────────────

const PHOTO_MODES: Array<{ value: SpeakerPhotoMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'photo', label: 'Photo' },
  { value: 'live', label: 'Live crop' },
  { value: 'initials', label: 'Initials' },
  { value: 'none', label: 'None' },
];

export function NowMinisteringClipEditor({
  data,
  project,
  onChange,
  onSetProjectPhoto,
  applyAll,
}: {
  data: NowMinisteringPayload;
  project: Project;
  onChange: (next: NowMinisteringPayload) => void;
  onSetProjectPhoto: (blobRef: string | undefined) => void;
  applyAll: ReactNode;
}) {
  const patch = (p: Partial<NowMinisteringPayload>) => onChange({ ...data, ...p });
  const images = (project.mediaLibrary ?? []).filter((m) => m.kind === 'image');
  const projectPhoto = project.settings.speakerPhotoBlobRef;
  const photoRef = data.photoBlobRef ?? projectPhoto;
  const mode = data.photoMode ?? 'auto';
  const hidden = new Set(data.hiddenFields ?? []);
  const toggle = (f: CardTextField) => () => patch({ hiddenFields: toggleHiddenField(data.hiddenFields, f) });
  return (
    <div className="space-y-3">
      <CardTextInput
        label="Speaker name"
        value={data.speakerName}
        placeholder={project.meta?.speakerName || 'Guest Minister'}
        onText={(v) => patch({ speakerName: v })}
      />
      <div className="grid grid-cols-2 gap-2">
        <CardTextInput
          label="Label"
          value={data.label}
          placeholder="Now Ministering"
          hidden={hidden.has('label')}
          onText={(v) => patch({ label: v })}
          onToggle={toggle('label')}
        />
        <CardTextInput
          label="Role"
          value={data.role ?? ''}
          placeholder="Senior Pastor"
          hidden={hidden.has('role')}
          onText={(v) => patch({ role: v || undefined })}
          onToggle={toggle('role')}
        />
        <CardTextInput
          label="Church name"
          value={data.churchName ?? ''}
          placeholder={project.meta?.brand?.churchName || 'Project church'}
          hidden={hidden.has('church')}
          onText={(v) => patch({ churchName: v || undefined })}
          onToggle={toggle('church')}
        />
        <CardTextInput
          label="Details"
          value={data.details ?? ''}
          placeholder="Sunday Service · 10 AM"
          hidden={hidden.has('details')}
          onText={(v) => patch({ details: v || undefined })}
          onToggle={toggle('details')}
        />
      </div>
      <p className="text-[10px] text-[#8b8ea3] leading-snug">
        Every theme uses these fields. Leave one empty or click its eye to take it off the card.
      </p>

      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5 space-y-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#FF8C5A]">Profile picture</span>
        <div className="flex rounded-lg bg-[#090a0f] border border-white/10 p-0.5 gap-0.5">
          {PHOTO_MODES.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => patch({ photoMode: o.value === 'auto' ? undefined : o.value })}
              className={`flex-1 rounded-md px-1 py-1 text-[10px] font-medium transition-colors ${
                mode === o.value ? 'bg-[#FF6B2B] text-[#1a0a03]' : 'text-[#b5b8cc] hover:bg-white/10'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-[#8b8ea3] leading-snug">
          Auto uses the photo below if there is one, otherwise a live crop of the preacher from the video, otherwise
          their initials. Cutout looks lift the preacher out of the video automatically.
        </p>
        {images.length === 0 ? (
          <p className="text-[10px] text-[#8b8ea3]">Import a photo into the Media Library to use it here.</p>
        ) : (
          <>
            <select
              aria-label="Profile photo"
              value={data.photoBlobRef ?? ''}
              onChange={(e) => patch({ photoBlobRef: e.target.value || undefined })}
              className={inputCls}
            >
              <option value="">{projectPhoto ? 'Project photo (default)' : 'No photo'}</option>
              {images.map((m) => (
                <option key={m.id} value={m.blobRef}>
                  {m.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!photoRef || photoRef === projectPhoto}
              onClick={() => onSetProjectPhoto(photoRef)}
              className="w-full rounded-lg border border-white/15 hover:border-white/30 disabled:opacity-40 py-1 text-[11px] text-[#E4E4E7]"
            >
              Use this photo for every Now Ministering
            </button>
          </>
        )}
      </div>

      {applyAll}
      <OverlayDesignEditor
        family="nowMinistering"
        mode="clip"
        locked={Boolean(data.designLocked)}
        defaults={getDesignDefaults('nowMinistering', project.settings, projectHasVideo(project))}
        override={data.design}
        layout={data.variant === 'card' ? 'fullscreen' : 'lower-third'}
        layoutAlwaysSet
        onLayoutChange={(layout) => patch({ variant: layout === 'lower-third' ? 'lower-third' : 'card' })}
        onChange={(design) => patch({ design })}
        mediaLibrary={project.mediaLibrary ?? []}
      />
    </div>
  );
}

// ── Points checklist ──────────────────────────────────────────────────────────

export function PointsClipEditor({
  data,
  project,
  clipStart,
  clipEnd,
  playheadSec,
  onSeek,
  onChange,
  onRetime,
  applyAll,
}: {
  data: PointsPayload;
  project: Project;
  clipStart: number;
  clipEnd: number;
  playheadSec: number;
  onSeek: (sec: number) => void;
  onChange: (next: PointsPayload) => void;
  /** Called when detection proposes a new span for the clip. */
  onRetime: (start: number, end: number) => void;
  applyAll: ReactNode;
}) {
  const patch = (p: Partial<PointsPayload>) => onChange({ ...data, ...p });
  const items = data.items ?? [];
  const setItem = (i: number, p: Partial<SermonPoint>) => patch({ items: items.map((it, k) => (k === i ? { ...it, ...p } : it)) });
  const sortItems = (list: SermonPoint[]) => list.toSorted((a, b) => a.atSec - b.atSec);

  const detect = () => {
    const words = project.words.filter((w) => w.end >= clipStart - 30 && w.start <= clipEnd + 120);
    const found = detectSermonPoints(words)[0];
    if (!found) return false;
    patch({ title: found.title, items: found.items, titleWord: found.titleWord });
    onRetime(Math.min(clipStart, found.startSec), Math.max(clipEnd, found.endSec));
    return true;
  };

  return (
    <div className="space-y-3">
      <Field label="Heading">
        <input
          type="text"
          value={data.title}
          placeholder="5 ways to be favoured by God and men"
          onChange={(e) => patch({ title: e.target.value })}
          className={inputCls}
        />
      </Field>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className={labelCls}>Points (appear at their time)</span>
          <button
            type="button"
            onClick={() => detect()}
            title="Find the list in the transcript under this clip"
            className="inline-flex items-center gap-1 text-[11px] text-[#FF8C5A] hover:text-[#FFB08A]"
          >
            <Wand2 className="w-3 h-3" /> Detect from transcript
          </button>
        </div>
        <ol className="space-y-1.5">
          {items.map((it, i) => (
            <li key={i} className="rounded-lg border border-white/10 bg-[#0d0f17] p-1.5 space-y-1">
              <div className="flex items-center gap-1.5">
                <span className="w-5 text-center font-mono text-[10px] text-[#8b8ea3]">{i + 1}</span>
                <input
                  type="text"
                  value={it.text}
                  onChange={(e) => setItem(i, { text: e.target.value })}
                  className="flex-1 rounded bg-[#090a0f] border border-white/15 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  aria-label={`Remove point ${i + 1}`}
                  onClick={() => patch({ items: items.filter((_, k) => k !== i) })}
                  className="p-1 text-[#8b8ea3] hover:text-[#FF8C5A]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1.5 pl-6">
                <button
                  type="button"
                  onClick={() => onSeek(it.atSec)}
                  className="font-mono text-[10px] text-[#b5b8cc] hover:text-white underline decoration-dotted"
                  title="Jump to this point"
                >
                  {formatTimecode(it.atSec)}
                </button>
                <input
                  type="number"
                  step={0.1}
                  aria-label={`Time of point ${i + 1} in seconds`}
                  value={Number(it.atSec.toFixed(2))}
                  onChange={(e) => setItem(i, { atSec: Number(e.target.value) || 0 })}
                  onBlur={() => patch({ items: sortItems(items) })}
                  className="w-20 rounded bg-[#090a0f] border border-white/15 px-1.5 py-0.5 font-mono text-[10px]"
                />
                <button
                  type="button"
                  onClick={() => patch({ items: sortItems(items.map((x, k) => (k === i ? { ...x, atSec: Number(playheadSec.toFixed(2)) } : x))) })}
                  className="inline-flex items-center gap-1 rounded border border-white/15 hover:border-white/30 px-1.5 py-0.5 text-[10px] text-[#E4E4E7]"
                  title="Set this point's time to the playhead"
                >
                  <Crosshair className="w-3 h-3" /> At playhead
                </button>
              </div>
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={() => {
            const last = items[items.length - 1]?.atSec ?? clipStart;
            const at = playheadSec > last && playheadSec <= clipEnd ? playheadSec : Math.min(clipEnd - 1, last + 4);
            patch({ items: sortItems([...items, { text: `Point ${items.length + 1}`, atSec: Number(at.toFixed(2)) }]) });
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/20 hover:border-white/40 py-1.5 text-[11px] text-[#D4D4D8]"
        >
          <ListPlus className="w-3.5 h-3.5" /> Add point (at playhead)
        </button>
      </div>

      <label className="flex items-center gap-2 cursor-pointer text-[11px] text-[#D4D4D8]">
        <input
          type="checkbox"
          checked={data.tickPrevious !== false}
          onChange={(e) => patch({ tickPrevious: e.target.checked ? undefined : false })}
          className="accent-[#FF6B2B]"
        />
        <Check className="w-3 h-3" /> Tick each point when the next one starts
      </label>

      <OverlayDesignEditor
        family="points"
        mode="clip"
        locked={Boolean(data.designLocked)}
        defaults={getDesignDefaults('points', project.settings, projectHasVideo(project))}
        override={data.design}
        layout={data.layout}
        onLayoutChange={(layout) => patch({ layout })}
        onChange={(design) => patch({ design })}
        mediaLibrary={project.mediaLibrary ?? []}
      />
      {applyAll}
    </div>
  );
}
