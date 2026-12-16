import type { InstalledBibleVersion } from '../types/project';
import { parseBibleFileContent } from './bibleLibrary';

/**
 * Online catalog of downloadable Bible versions.
 *
 * Source: github.com/Beblia/Holy-Bible-XML-Format — ~1,050 full Bibles in 200+ languages,
 * one XML file per version named `<Language><Code>Bible.xml` (e.g. EnglishNKJBible.xml).
 * raw.githubusercontent.com serves them with CORS `*`, so the browser downloads directly.
 *
 * Note: the repo carries no license; many modern versions (NIV, NKJV, ESV, NLT, AMP…) are
 * copyrighted by their publishers. Each file's `status` attribute holds the copyright line,
 * which we keep on the installed version so the user can see it.
 */

export const CATALOG_REPO = 'Beblia/Holy-Bible-XML-Format';
const CATALOG_BRANCH = 'master';
const TREE_URL = `https://api.github.com/repos/${CATALOG_REPO}/git/trees/${CATALOG_BRANCH}?recursive=1`;
const RAW_BASE = `https://raw.githubusercontent.com/${CATALOG_REPO}/${CATALOG_BRANCH}/`;
const CACHE_KEY = 'sermoncutter-bible-catalog-v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface BibleCatalogEntry {
  /** Version code used on scripture clips, e.g. NKJV, AMP, YORUBA-2010. */
  id: string;
  /** Other codes that refer to the same version (e.g. NKJ for NKJV). */
  aliases: string[];
  name: string;
  language: string;
  fileName: string;
  url: string;
  sizeBytes: number;
  /** Known public-domain text. false = copyrighted or unknown. */
  publicDomain: boolean;
  /** Same text as the bundled KJV: nothing to download. */
  bundled?: boolean;
}

interface EnglishMeta {
  id: string;
  name: string;
  aliases?: string[];
  publicDomain?: boolean;
  bundled?: boolean;
}

/** Beblia English file codes → the codes preachers actually say / the LLM emits. */
const ENGLISH_META: Record<string, EnglishMeta> = {
  ASV: { id: 'ASV', name: 'American Standard Version (1901)', publicDomain: true },
  Amplified: { id: 'AMP', name: 'Amplified Bible', aliases: ['AMPLIFIED'] },
  AmplifiedClassic: { id: 'AMPC', name: 'Amplified Bible, Classic Edition' },
  Berean: { id: 'BSB', name: 'Berean Standard Bible', aliases: ['BEREAN'], publicDomain: true },
  CSB: { id: 'CSB', name: 'Christian Standard Bible' },
  Darby: { id: 'DARBY', name: 'Darby Translation (1890)', aliases: ['DBY'], publicDomain: true },
  EASY: { id: 'EASY', name: 'EasyEnglish Bible' },
  ERV: { id: 'ERV', name: 'Easy-to-Read Version' },
  ESV: { id: 'ESV', name: 'English Standard Version' },
  GNT: { id: 'GNT', name: 'Good News Translation', aliases: ['GNB', 'TEV'] },
  GW: { id: 'GW', name: "GOD'S WORD Translation", aliases: ['GWT'] },
  HCSB: { id: 'HCSB', name: 'Holman Christian Standard Bible' },
  KJ: { id: 'KJV', name: 'King James Version', aliases: ['KJ', 'AV'], publicDomain: true, bundled: true },
  LSB: { id: 'LSB', name: 'Legacy Standard Bible' },
  MEV: { id: 'MEV', name: 'Modern English Version' },
  NASB: { id: 'NASB', name: 'New American Standard Bible (2020)', aliases: ['NASB2020'] },
  NASU: { id: 'NASB1995', name: 'New American Standard Bible (1995)', aliases: ['NASU', 'NASB95'] },
  NET: { id: 'NET', name: 'New English Translation' },
  NIRV: { id: 'NIRV', name: "New International Reader's Version" },
  NIV: { id: 'NIV', name: 'New International Version' },
  NKJ: { id: 'NKJV', name: 'New King James Version', aliases: ['NKJ'] },
  NLT: { id: 'NLT', name: 'New Living Translation' },
  NRSV: { id: 'NRSV', name: 'New Revised Standard Version' },
  Passion: { id: 'TPT', name: 'The Passion Translation', aliases: ['PASSION'] },
  RSV: { id: 'RSV', name: 'Revised Standard Version' },
  TL: { id: 'TLB', name: 'The Living Bible', aliases: ['TL', 'LIVING BIBLE'] },
  Tyndale1537: { id: 'MATTHEW1537', name: 'Matthew Bible / Tyndale (1537)', aliases: ['TYNDALE'], publicDomain: true },
  YLT: { id: 'YLT', name: "Young's Literal Translation (1898)", publicDomain: true },
};

const FILE_RE = /^([A-Z][a-z]+)(.*)Bible\.xml$/;

function normCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Turns one repo file name into a catalog entry, or null if it is not a Bible file. */
export function catalogEntryFromFile(fileName: string, sizeBytes: number): BibleCatalogEntry | null {
  const m = FILE_RE.exec(fileName);
  if (!m) return null;
  const language = m[1];
  const rawCode = m[2];
  const url = RAW_BASE + encodeURIComponent(fileName);

  if (language === 'English') {
    const meta = ENGLISH_META[rawCode];
    const id = meta?.id ?? (normCode(rawCode) || 'ENGLISH');
    return {
      id,
      aliases: meta?.aliases ?? (rawCode && normCode(rawCode) !== id ? [rawCode] : []),
      name: meta?.name ?? `English ${rawCode || 'Bible'}`,
      language,
      fileName,
      url,
      sizeBytes,
      publicDomain: Boolean(meta?.publicDomain),
      bundled: meta?.bundled,
    };
  }

  const code = rawCode.replace(/([a-z])([A-Z0-9])/g, '$1 $2').trim();
  const idSuffix = normCode(rawCode);
  return {
    id: idSuffix ? `${language.toUpperCase()}-${idSuffix}` : language.toUpperCase(),
    aliases: [],
    name: code ? `${language} — ${code}` : `${language} Bible`,
    language,
    fileName,
    url,
    sizeBytes,
    publicDomain: false,
  };
}

export function buildCatalogFromTree(tree: Array<{ path: string; size?: number; type?: string }>): BibleCatalogEntry[] {
  const entries: BibleCatalogEntry[] = [];
  for (const node of tree) {
    if (node.type && node.type !== 'blob') continue;
    if (node.path.includes('/')) continue;
    const entry = catalogEntryFromFile(node.path, node.size ?? 0);
    if (entry) entries.push(entry);
  }
  return entries.toSorted((a, b) => {
    if (a.language !== b.language) {
      if (a.language === 'English') return -1;
      if (b.language === 'English') return 1;
      return a.language.localeCompare(b.language);
    }
    return a.id.localeCompare(b.id);
  });
}

interface CachedCatalog {
  fetchedAt: number;
  entries: BibleCatalogEntry[];
}

function readCache(): CachedCatalog | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CACHE_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedCatalog;
    return Array.isArray(parsed.entries) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCache(entries: BibleCatalogEntry[]): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), entries }));
  } catch {
    // Quota errors are fine: we just refetch next time.
  }
}

let inflight: Promise<BibleCatalogEntry[]> | null = null;

/**
 * Lists every Bible in the repo. Cached for a week (GitHub allows 60 unauthenticated API
 * calls an hour), and a stale cache is used if GitHub can't be reached.
 */
export function loadBibleCatalog(opts: { force?: boolean } = {}): Promise<BibleCatalogEntry[]> {
  const cached = readCache();
  if (!opts.force && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return Promise.resolve(cached.entries);
  }
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch(TREE_URL, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`GitHub returned HTTP ${res.status}`);
      const json = (await res.json()) as { tree?: Array<{ path: string; size?: number; type?: string }> };
      const entries = buildCatalogFromTree(json.tree ?? []);
      if (entries.length === 0) throw new Error('The Bible repo listing was empty.');
      writeCache(entries);
      return entries;
    } catch (err) {
      if (cached) return cached.entries;
      throw new Error(`Could not load the Bible catalog: ${(err as Error).message}`);
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Finds the catalog entry for a version code as written on a clip (NKJV, nkjv, NKJ…). */
export function findCatalogEntry(
  catalog: BibleCatalogEntry[],
  version: string | null | undefined,
): BibleCatalogEntry | null {
  if (!version) return null;
  const want = normCode(version);
  if (!want) return null;
  return (
    catalog.find((e) => normCode(e.id) === want) ??
    catalog.find((e) => e.aliases.some((a) => normCode(a) === want)) ??
    null
  );
}

/** True when the version code needs no download (bundled KJV, or a non-version label). */
export function isBuiltInVersion(version: string | null | undefined): boolean {
  const v = normCode(version ?? '');
  return !v || v === 'KJV' || v === 'KJ' || v === 'AV' || v === 'SPOKEN' || v === 'SPOKENWORDS';
}

export function isVersionInstalled(
  installed: InstalledBibleVersion[],
  version: string | null | undefined,
  catalog: BibleCatalogEntry[] = [],
): boolean {
  if (isBuiltInVersion(version)) return true;
  const want = normCode(version ?? '');
  const entry = findCatalogEntry(catalog, version);
  const ids = new Set([want, ...(entry ? [normCode(entry.id), ...entry.aliases.map(normCode)] : [])]);
  return installed.some((b) => ids.has(normCode(b.id)));
}

function extractCopyright(xmlHead: string): string | undefined {
  const m = /<bible\b[^>]*\bstatus\s*=\s*"([^"]*)"/i.exec(xmlHead);
  return m?.[1]?.trim() || undefined;
}

/** Downloads one catalog Bible with progress, parses it and returns it ready to install. */
export async function downloadCatalogBible(
  entry: BibleCatalogEntry,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<InstalledBibleVersion> {
  const res = await fetch(entry.url, { signal });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}).`);

  let text: string;
  const total = Number(res.headers.get('content-length')) || entry.sizeBytes;
  if (res.body && onProgress) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (total > 0) onProgress(Math.min(0.99, received / total));
    }
    const all = new Uint8Array(received);
    let offset = 0;
    for (const c of chunks) {
      all.set(c, offset);
      offset += c.length;
    }
    text = new TextDecoder('utf-8').decode(all);
  } else {
    text = await res.text();
  }

  const { dataset, format } = parseBibleFileContent(text, entry.fileName);
  onProgress?.(1);
  return {
    id: entry.id,
    name: entry.name,
    format,
    sourceUrl: entry.url,
    installedAt: Date.now(),
    language: entry.language,
    copyright: extractCopyright(text.slice(0, 2000)),
    dataset,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
