import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Check, Download, RefreshCw, Search, Trash2 } from 'lucide-react';
import {
  CATALOG_REPO,
  findCatalogEntry,
  formatBytes,
  isBuiltInVersion,
  isVersionInstalled,
  type BibleCatalogEntry,
} from '../analysis/bibleCatalog';
import { useBibleCatalog } from '../hooks/useBibleCatalog';
import { useProjectStore } from '../store/useProjectStore';

type Filter = 'all' | 'installed' | 'missing';
const MAX_ROWS = 150;

/** Versions named on this project's scripture clips that aren't installed yet. */
export function useMissingProjectVersions(entries: BibleCatalogEntry[]) {
  const clips = useProjectStore((s) => s.project.clips);
  const bibleVersions = useProjectStore((s) => s.bibleVersions);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of clips) {
      if (c.payload.type !== 'scripture') continue;
      const v = c.payload.data.version?.trim();
      if (!v || isBuiltInVersion(v) || isVersionInstalled(bibleVersions, v, entries)) continue;
      const key = v.toUpperCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].map(([version, clipCount]) => ({
      version,
      clipCount,
      entry: findCatalogEntry(entries, version),
    }));
  }, [clips, bibleVersions, entries]);
}

export function BibleLibraryBrowser() {
  const { entries, status, error, downloads, load, install } = useBibleCatalog();
  const bibleVersions = useProjectStore((s) => s.bibleVersions);
  const removeBibleVersion = useProjectStore((s) => s.removeBibleVersion);
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('English');
  const [filter, setFilter] = useState<Filter>('all');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const missing = useMissingProjectVersions(entries);
  const missingIds = useMemo(
    () => new Set(missing.flatMap((m) => (m.entry ? [m.entry.id] : []))),
    [missing],
  );

  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) counts.set(e.language, (counts.get(e.language) ?? 0) + 1);
    return [...counts.entries()].toSorted((a, b) => a[0].localeCompare(b[0]));
  }, [entries]);

  const installedIds = useMemo(
    () => new Set(bibleVersions.map((b) => b.id.toUpperCase())),
    [bibleVersions],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (language !== 'all' && e.language !== language && !q) return false;
      if (q) {
        const hay = `${e.id} ${e.name} ${e.language} ${e.aliases.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
        if (language !== 'all' && e.language !== language) return false;
      }
      const installed = installedIds.has(e.id.toUpperCase());
      if (filter === 'installed') return installed || e.bundled;
      if (filter === 'missing') return missingIds.has(e.id);
      return true;
    });
  }, [entries, query, language, filter, installedIds, missingIds]);

  const runInstall = async (entry: BibleCatalogEntry) => {
    setMessage(`Downloading ${entry.id}…`);
    const res = await install(entry);
    setMessage(res.message);
  };

  // Local imports (custom URL / file) that aren't from the catalog.
  const localOnly = bibleVersions.filter((b) => !entries.some((e) => e.id === b.id));

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] text-[#989ab0]">
          Browse and download versions straight from{' '}
          <a
            href={`https://github.com/${CATALOG_REPO}`}
            target="_blank"
            rel="noreferrer"
            className="text-white underline decoration-white/30 hover:decoration-white"
          >
            {CATALOG_REPO}
          </a>
          {entries.length > 0 && <> — {entries.length.toLocaleString()} Bibles in {languages.length} languages</>}.
          KJV is bundled. Downloaded versions work offline.
        </p>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={status === 'loading'}
          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2 py-1 text-[11px] disabled:opacity-40"
          title="Reload the list from GitHub"
        >
          <RefreshCw className={`w-3 h-3 ${status === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {missing.length > 0 && (
        <div className="rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-3 space-y-2">
          <p className="text-[11px] font-semibold text-amber-200 inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            Missing versions used in this project
          </p>
          <div className="flex flex-wrap gap-2">
            {missing.map((m) => {
              const progress = m.entry ? downloads[m.entry.id] : undefined;
              return (
                <div
                  key={m.version}
                  className="inline-flex items-center gap-2 rounded-md bg-[#090a0f] border border-white/10 pl-2.5 pr-1 py-1 text-[11px]"
                >
                  <strong className="font-mono text-amber-200">{m.version}</strong>
                  <span className="text-[#989ab0]">
                    {m.clipCount} clip{m.clipCount === 1 ? '' : 's'}
                  </span>
                  {m.entry ? (
                    <button
                      type="button"
                      disabled={progress !== undefined}
                      onClick={() => m.entry && void runInstall(m.entry)}
                      className="inline-flex items-center gap-1 rounded bg-[#FF6B2B] text-[#090a0f] font-semibold px-2 py-0.5 disabled:opacity-60"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      {progress !== undefined ? `${Math.round(progress * 100)}%` : 'Download & fill'}
                    </button>
                  ) : (
                    <span className="px-1.5 text-[#989ab0]">
                      {status === 'ready' ? 'not in catalog' : '…'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_150px] gap-2">
        <label className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#989ab0]" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search NKJV, Amplified, Yoruba, Reina-Valera…"
            aria-label="Search Bible versions"
            className="w-full rounded-lg bg-[#090a0f] border border-white/15 pl-8 pr-2.5 py-1.5 text-xs"
          />
        </label>
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          aria-label="Language"
          className="rounded-lg bg-[#090a0f] border border-white/15 px-2 py-1.5 text-xs"
        >
          <option value="all">All languages</option>
          {languages.map(([lang, n]) => (
            <option key={lang} value={lang}>
              {lang} ({n})
            </option>
          ))}
        </select>
      </div>

      <div className="flex gap-1 text-[11px]" role="tablist" aria-label="Filter versions">
        {(
          [
            ['all', 'All'],
            ['installed', `Installed (${bibleVersions.length + 1})`],
            ['missing', `Missing (${missingIds.size})`],
          ] as Array<[Filter, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            onClick={() => setFilter(key)}
            className={`rounded-md px-2.5 py-1 border ${
              filter === key
                ? 'border-[#FF6B2B]/60 bg-[#FF6B2B]/15 text-white'
                : 'border-white/10 text-[#989ab0] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {status === 'loading' && entries.length === 0 && (
        <p className="text-[11px] text-[#989ab0]">Loading the Bible catalog from GitHub…</p>
      )}
      {status === 'error' && (
        <p className="text-[11px] text-red-300">
          {error} Check your connection and press Refresh. Custom URL and file import still work below.
        </p>
      )}

      {entries.length > 0 && (
        <ul className="max-h-80 overflow-y-auto rounded-lg border border-white/10 divide-y divide-white/[0.06] bg-[#090a0f]">
          {rows.slice(0, MAX_ROWS).map((e) => {
            const installed = installedIds.has(e.id.toUpperCase());
            const progress = downloads[e.id];
            const isMissing = missingIds.has(e.id);
            const copyright = bibleVersions.find((b) => b.id === e.id)?.copyright;
            return (
              <li key={e.fileName} className="flex items-center gap-3 px-3 py-2 text-xs">
                <span className="w-24 shrink-0 font-mono font-semibold text-[#FF6B2B] truncate" title={e.id}>
                  {e.id}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-white">{e.name}</span>
                  <span className="block truncate text-[10px] text-[#989ab0]" title={copyright}>
                    {e.language} · {formatBytes(e.sizeBytes)} ·{' '}
                    {e.publicDomain ? 'Public domain' : copyright ?? '© publisher — check usage rights'}
                  </span>
                </span>
                {isMissing && (
                  <span className="shrink-0 rounded bg-amber-400/15 text-amber-200 px-1.5 py-0.5 text-[10px] font-semibold">
                    Missing
                  </span>
                )}
                <span className="shrink-0 w-28 flex justify-end">
                  {e.bundled ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-teal-300">
                      <Check className="w-3 h-3" aria-hidden="true" /> Bundled
                    </span>
                  ) : progress !== undefined ? (
                    <span className="w-full">
                      <span className="block h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <span
                          className="block h-full bg-[#FF6B2B] transition-[width]"
                          style={{ width: `${Math.round(progress * 100)}%` }}
                        />
                      </span>
                      <span className="block text-right text-[10px] text-[#989ab0] mt-0.5">
                        {progress >= 1 ? 'Installing…' : `${Math.round(progress * 100)}%`}
                      </span>
                    </span>
                  ) : installed ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] text-teal-300">
                        <Check className="w-3 h-3" aria-hidden="true" /> Installed
                      </span>
                      <button
                        type="button"
                        onClick={() => void removeBibleVersion(e.id)}
                        aria-label={`Remove ${e.id}`}
                        title={`Remove ${e.id}`}
                        className="text-[#989ab0] hover:text-red-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void runInstall(e)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                        isMissing
                          ? 'bg-[#FF6B2B] text-[#090a0f]'
                          : 'border border-white/15 bg-white/5 hover:bg-white/10 text-white'
                      }`}
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      Download
                    </button>
                  )}
                </span>
              </li>
            );
          })}
          {rows.length === 0 && (
            <li className="px-3 py-4 text-center text-[11px] text-[#989ab0]">No versions match.</li>
          )}
          {rows.length > MAX_ROWS && (
            <li className="px-3 py-2 text-center text-[10px] text-[#989ab0]">
              Showing {MAX_ROWS} of {rows.length}. Search or pick a language to narrow the list.
            </li>
          )}
        </ul>
      )}

      {message && <p className="text-[11px] text-teal-300">{message}</p>}

      {localOnly.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] uppercase tracking-wide text-[#989ab0]">Imported from URL or file</p>
          {localOnly.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between rounded-lg bg-[#090a0f] border border-white/10 px-3 py-1.5 text-xs"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <BookOpen className="w-3 h-3 text-[#FF6B2B] shrink-0" aria-hidden="true" />
                <strong className="font-mono text-[#FF6B2B]">{b.id}</strong>
                <span className="truncate">{b.name}</span>
              </span>
              <button
                type="button"
                onClick={() => void removeBibleVersion(b.id)}
                className="inline-flex items-center gap-1 text-red-300 hover:underline text-[11px]"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
