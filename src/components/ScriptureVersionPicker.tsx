import { useEffect } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import type { ScripturePayload } from '../types/project';
import {
  findCatalogEntry,
  isVersionInstalled,
  type BibleCatalogEntry,
} from '../analysis/bibleCatalog';
import { resolveScriptureVerses } from '../analysis/bibleLibrary';
import { loadKjvIndex } from '../analysis/kjvIndex';
import { useBibleCatalog } from '../hooks/useBibleCatalog';
import { useProjectStore } from '../store/useProjectStore';

const DOWNLOAD_PREFIX = 'download:';

interface Props {
  data: ScripturePayload;
  onChange: (next: ScripturePayload) => void;
}

/** Version dropdown: installed versions, plus catalog versions that download on pick. */
export function ScriptureVersionSelect({ data, onChange }: Props) {
  const bibleVersions = useProjectStore((s) => s.bibleVersions);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);
  const { entries, load, install } = useBibleCatalog();

  useEffect(() => {
    void load();
  }, [load]);

  const current = data.version ?? 'KJV';
  const installedIds = new Set(bibleVersions.map((b) => b.id.toUpperCase()));
  const downloadable = entries.filter(
    (e) => e.language === 'English' && !e.bundled && !installedIds.has(e.id.toUpperCase()),
  );
  const currentKnown =
    current.toUpperCase() === 'KJV' ||
    installedIds.has(current.toUpperCase()) ||
    downloadable.some((e) => e.id.toUpperCase() === current.toUpperCase());

  const applyInstalled = async (nextVer: string) => {
    const kjv = await loadKjvIndex().catch(() => null);
    const resolved = resolveScriptureVerses({
      kjv,
      installedBibles: useProjectStore.getState().bibleVersions,
      preferredVersion: nextVer,
      book: data.book,
      chapter: data.chapter,
      verseStart: data.verseStart,
      verseEnd: data.verseEnd,
      spokenFallbackText: data.spokenText,
    });
    onChange({
      ...data,
      version: nextVer,
      kjvText: resolved.verses.map((v) => v.text).join(' ') || data.kjvText,
      versesList: resolved.verses.length > 0 ? resolved.verses : data.versesList,
      textSource: resolved.matchedFromLibrary ? 'kjv' : data.textSource,
    });
    setStatusMessage(
      resolved.matchedFromLibrary
        ? `Loaded ${data.reference} from ${resolved.resolvedVersion}.`
        : `${nextVer} isn't installed. Download it from the Bible Library.`,
    );
  };

  const pickDownload = async (entry: BibleCatalogEntry) => {
    // Label the clip first; the install refills every clip set to this version.
    onChange({ ...data, version: entry.id });
    await install(entry);
  };

  return (
    <label className="space-y-1">
      <span className="text-[#989ab0]">Version</span>
      <select
        aria-label="Bible version"
        value={current}
        onChange={(e) => {
          const v = e.target.value;
          if (v.startsWith(DOWNLOAD_PREFIX)) {
            const entry = entries.find((x) => x.id === v.slice(DOWNLOAD_PREFIX.length));
            if (entry) void pickDownload(entry);
            return;
          }
          void applyInstalled(v);
        }}
        className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5"
      >
        <option value="KJV">KJV (Bundled)</option>
        {bibleVersions.length > 0 && (
          <optgroup label="Installed">
            {bibleVersions.map((bv) => (
              <option key={bv.id} value={bv.id}>
                {bv.id}
              </option>
            ))}
          </optgroup>
        )}
        {!currentKnown && <option value={current}>{current} (missing)</option>}
        {downloadable.length > 0 && (
          <optgroup label="Download from library">
            {downloadable.map((e) =>
              e.id.toUpperCase() === current.toUpperCase() ? (
                <option key={e.id} value={current}>
                  {e.id} (missing)
                </option>
              ) : (
                <option key={e.id} value={DOWNLOAD_PREFIX + e.id}>
                  ↓ {e.id} — {e.name}
                </option>
              ),
            )}
          </optgroup>
        )}
      </select>
    </label>
  );
}

/** Shown under the reference row when the clip's version isn't downloaded yet. */
export function ScriptureVersionMissingNotice({ data }: { data: ScripturePayload }) {
  const bibleVersions = useProjectStore((s) => s.bibleVersions);
  const { entries, status, downloads, install } = useBibleCatalog();
  if (isVersionInstalled(bibleVersions, data.version, entries)) return null;

  const entry = findCatalogEntry(entries, data.version);
  const progress = entry ? downloads[entry.id] : undefined;

  return (
    <div className="flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-2 text-[11px]">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" aria-hidden="true" />
      <span className="flex-1 text-amber-100">
        <strong className="font-mono">{data.version}</strong> missing.{' '}
        <span className="text-amber-100/70">
          {entry
            ? 'Showing KJV text until it’s downloaded.'
            : status === 'ready'
              ? 'Not in the online library. Import it in Settings › Bible Library.'
              : 'Checking the online library…'}
        </span>
      </span>
      {entry &&
        (progress !== undefined ? (
          <span className="w-20 shrink-0">
            <span className="block h-1.5 rounded-full bg-white/10 overflow-hidden">
              <span
                className="block h-full bg-[#FF6B2B] transition-[width]"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </span>
            <span className="block text-right text-[10px] text-amber-100/70 mt-0.5">
              {progress >= 1 ? 'Installing…' : `${Math.round(progress * 100)}%`}
            </span>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void install(entry)}
            className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[#FF6B2B] text-[#090a0f] font-semibold px-2 py-1"
          >
            <Download className="w-3 h-3" aria-hidden="true" />
            Download &amp; fill
          </button>
        ))}
    </div>
  );
}
