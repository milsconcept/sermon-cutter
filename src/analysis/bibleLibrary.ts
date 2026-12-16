import type { InstalledBibleVersion } from '../types/project';
import {
  buildKjvIndex,
  type KjvBook,
  type KjvDataset,
  type KjvIndex,
} from './kjvIndex';

export interface BiblePresetSource {
  id: string;
  name: string;
  format: 'json' | 'xml';
  url: string;
  licenseNote: string;
}

export const PUBLIC_BIBLE_PRESETS: BiblePresetSource[] = [
  {
    id: 'BBE',
    name: 'Bible in Basic English (BBE)',
    format: 'json',
    url: 'https://raw.githubusercontent.com/thiagobodruk/bible/master/json/en_bbe.json',
    licenseNote: 'Public domain plain-English text (GitHub thiagobodruk/bible)',
  },
  {
    id: 'ASV',
    name: 'American Standard Version (ASV 1901)',
    format: 'xml',
    url: 'https://raw.githubusercontent.com/Beblia/Holy-Bible-XML-Format/master/EnglishASVBible.xml',
    licenseNote: 'Public domain XML format (GitHub Beblia/Holy-Bible-XML-Format)',
  },
];

interface CanonicalBookDef {
  name: string;
  abbr: string;
  osis: string[];
  aliases: string[];
}

export const CANONICAL_BOOKS: CanonicalBookDef[] = [
  { name: 'Genesis', abbr: 'gn', osis: ['gen'], aliases: ['genesis', 'gen', 'ge'] },
  { name: 'Exodus', abbr: 'ex', osis: ['exod'], aliases: ['exodus', 'exod', 'exo', 'ex'] },
  { name: 'Leviticus', abbr: 'lv', osis: ['lev'], aliases: ['leviticus', 'lev', 'le'] },
  { name: 'Numbers', abbr: 'nm', osis: ['num'], aliases: ['numbers', 'num', 'nu'] },
  { name: 'Deuteronomy', abbr: 'dt', osis: ['deut'], aliases: ['deuteronomy', 'deut', 'deu', 'dt'] },
  { name: 'Joshua', abbr: 'js', osis: ['josh'], aliases: ['joshua', 'josh', 'jos'] },
  { name: 'Judges', abbr: 'jg', osis: ['judg'], aliases: ['judges', 'judg', 'jdg'] },
  { name: 'Ruth', abbr: 'rt', osis: ['ruth'], aliases: ['ruth', 'ru', 'rut'] },
  { name: '1 Samuel', abbr: '1sm', osis: ['1sam'], aliases: ['1 samuel', '1 sam', '1sa', '1sm', 'first samuel', '1st samuel'] },
  { name: '2 Samuel', abbr: '2sm', osis: ['2sam'], aliases: ['2 samuel', '2 sam', '2sa', '2sm', 'second samuel', '2nd samuel'] },
  { name: '1 Kings', abbr: '1kgs', osis: ['1kgs', '1ki'], aliases: ['1 kings', '1 kgs', '1ki', 'first kings', '1st kings'] },
  { name: '2 Kings', abbr: '2kgs', osis: ['2kgs', '2ki'], aliases: ['2 kings', '2 kgs', '2ki', 'second kings', '2nd kings'] },
  { name: '1 Chronicles', abbr: '1ch', osis: ['1chr'], aliases: ['1 chronicles', '1 chron', '1ch', 'first chronicles', '1st chronicles'] },
  { name: '2 Chronicles', abbr: '2ch', osis: ['2chr'], aliases: ['2 chronicles', '2 chron', '2ch', 'second chronicles', '2nd chronicles'] },
  { name: 'Ezra', abbr: 'ezr', osis: ['ezra'], aliases: ['ezra', 'ezr'] },
  { name: 'Nehemiah', abbr: 'ne', osis: ['neh'], aliases: ['nehemiah', 'neh', 'ne'] },
  { name: 'Esther', abbr: 'et', osis: ['esth'], aliases: ['esther', 'esth', 'est'] },
  { name: 'Job', abbr: 'job', osis: ['job'], aliases: ['job', 'jb'] },
  { name: 'Psalms', abbr: 'ps', osis: ['ps', 'psa'], aliases: ['psalms', 'psalm', 'ps', 'psa', 'psm'] },
  { name: 'Proverbs', abbr: 'prv', osis: ['prov', 'pro'], aliases: ['proverbs', 'prov', 'pro', 'prv'] },
  { name: 'Ecclesiastes', abbr: 'ec', osis: ['eccl', 'ecc'], aliases: ['ecclesiastes', 'eccles', 'eccl', 'ecc'] },
  { name: 'Song of Solomon', abbr: 'so', osis: ['song', 'sos'], aliases: ['song of solomon', 'song of songs', 'songs of solomon', 'song', 'sos'] },
  { name: 'Isaiah', abbr: 'is', osis: ['isa'], aliases: ['isaiah', 'isa', 'is'] },
  { name: 'Jeremiah', abbr: 'jr', osis: ['jer'], aliases: ['jeremiah', 'jer', 'je'] },
  { name: 'Lamentations', abbr: 'lm', osis: ['lam'], aliases: ['lamentations', 'lam', 'la'] },
  { name: 'Ezekiel', abbr: 'ez', osis: ['ezek', 'eze'], aliases: ['ezekiel', 'ezek', 'eze'] },
  { name: 'Daniel', abbr: 'dn', osis: ['dan'], aliases: ['daniel', 'dan', 'da'] },
  { name: 'Hosea', abbr: 'ho', osis: ['hos'], aliases: ['hosea', 'hos', 'ho'] },
  { name: 'Joel', abbr: 'jl', osis: ['joel'], aliases: ['joel', 'joe', 'jl'] },
  { name: 'Amos', abbr: 'am', osis: ['amos'], aliases: ['amos', 'amo', 'am'] },
  { name: 'Obadiah', abbr: 'ob', osis: ['obad'], aliases: ['obadiah', 'obad', 'ob'] },
  { name: 'Jonah', abbr: 'jn', osis: ['jonah', 'jon'], aliases: ['jonah', 'jon'] },
  { name: 'Micah', abbr: 'mi', osis: ['mic'], aliases: ['micah', 'mic', 'mi'] },
  { name: 'Nahum', abbr: 'na', osis: ['nah'], aliases: ['nahum', 'nah', 'na'] },
  { name: 'Habakkuk', abbr: 'hk', osis: ['hab'], aliases: ['habakkuk', 'hab'] },
  { name: 'Zephaniah', abbr: 'zp', osis: ['zeph', 'zep'], aliases: ['zephaniah', 'zeph', 'zep'] },
  { name: 'Haggai', abbr: 'hg', osis: ['hag'], aliases: ['haggai', 'hag', 'hg'] },
  { name: 'Zechariah', abbr: 'zc', osis: ['zech', 'zec'], aliases: ['zechariah', 'zech', 'zec'] },
  { name: 'Malachi', abbr: 'ml', osis: ['mal'], aliases: ['malachi', 'mal'] },
  { name: 'Matthew', abbr: 'mt', osis: ['matt', 'mat'], aliases: ['matthew', 'matt', 'mat', 'mt'] },
  { name: 'Mark', abbr: 'mk', osis: ['mark', 'mrk'], aliases: ['mark', 'mrk', 'mk'] },
  { name: 'Luke', abbr: 'lk', osis: ['luke', 'luk'], aliases: ['luke', 'luk', 'lk'] },
  { name: 'John', abbr: 'jo', osis: ['john', 'jhn'], aliases: ['john', 'jhn', 'jn', 'jo'] },
  { name: 'Acts', abbr: 'act', osis: ['acts', 'act'], aliases: ['acts', 'act', 'acts of the apostles'] },
  { name: 'Romans', abbr: 'rm', osis: ['rom'], aliases: ['romans', 'rom', 'ro', 'rm'] },
  { name: '1 Corinthians', abbr: '1co', osis: ['1cor'], aliases: ['1 corinthians', '1 cor', '1co', 'first corinthians', '1st corinthians'] },
  { name: '2 Corinthians', abbr: '2co', osis: ['2cor'], aliases: ['2 corinthians', '2 cor', '2co', 'second corinthians', '2nd corinthians'] },
  { name: 'Galatians', abbr: 'gl', osis: ['gal'], aliases: ['galatians', 'gal', 'ga'] },
  { name: 'Ephesians', abbr: 'eph', osis: ['eph'], aliases: ['ephesians', 'eph', 'ep'] },
  { name: 'Philippians', abbr: 'ph', osis: ['phil', 'php'], aliases: ['philippians', 'phil', 'php'] },
  { name: 'Colossians', abbr: 'cl', osis: ['col'], aliases: ['colossians', 'col'] },
  { name: '1 Thessalonians', abbr: '1ts', osis: ['1thess', '1th'], aliases: ['1 thessalonians', '1 thess', '1th', '1ts', 'first thessalonians', '1st thessalonians'] },
  { name: '2 Thessalonians', abbr: '2ts', osis: ['2thess', '2th'], aliases: ['2 thessalonians', '2 thess', '2th', '2ts', 'second thessalonians', '2nd thessalonians'] },
  { name: '1 Timothy', abbr: '1tm', osis: ['1tim', '1ti'], aliases: ['1 timothy', '1 tim', '1ti', '1tm', 'first timothy', '1st timothy'] },
  { name: '2 Timothy', abbr: '2tm', osis: ['2tim', '2ti'], aliases: ['2 timothy', '2 tim', '2ti', '2tm', 'second timothy', '2nd timothy'] },
  { name: 'Titus', abbr: 'tt', osis: ['titus', 'tit'], aliases: ['titus', 'tit', 'tt'] },
  { name: 'Philemon', abbr: 'phm', osis: ['phlm', 'phm'], aliases: ['philemon', 'phlm', 'philem', 'phm'] },
  { name: 'Hebrews', abbr: 'hb', osis: ['heb'], aliases: ['hebrews', 'heb', 'hb'] },
  { name: 'James', abbr: 'jm', osis: ['jas', 'jam'], aliases: ['james', 'jas', 'jam', 'jm'] },
  { name: '1 Peter', abbr: '1pe', osis: ['1pet', '1pe'], aliases: ['1 peter', '1 pet', '1pe', '1pt', 'first peter', '1st peter'] },
  { name: '2 Peter', abbr: '2pe', osis: ['2pet', '2pe'], aliases: ['2 peter', '2 pet', '2pe', '2pt', 'second peter', '2nd peter'] },
  { name: '1 John', abbr: '1jo', osis: ['1john', '1jn'], aliases: ['1 john', '1 jn', '1jo', 'first john', '1st john'] },
  { name: '2 John', abbr: '2jo', osis: ['2john', '2jn'], aliases: ['2 john', '2 jn', '2jo', 'second john', '2nd john'] },
  { name: '3 John', abbr: '3jo', osis: ['3john', '3jn'], aliases: ['3 john', '3 jn', '3jo', 'third john', '3rd john'] },
  { name: 'Jude', abbr: 'jd', osis: ['jude', 'jud'], aliases: ['jude', 'jud', 'jd'] },
  { name: 'Revelation', abbr: 're', osis: ['rev'], aliases: ['revelation', 'revelations', 'rev', 're'] },
];

const BOOK_LOOKUP = new Map<string, CanonicalBookDef>();
for (const def of CANONICAL_BOOKS) {
  BOOK_LOOKUP.set(def.name.toLowerCase(), def);
  BOOK_LOOKUP.set(def.abbr.toLowerCase(), def);
  for (const o of def.osis) BOOK_LOOKUP.set(o.toLowerCase(), def);
  for (const a of def.aliases) BOOK_LOOKUP.set(a.toLowerCase(), def);
}

function canonicalizeBookDef(raw: string | number): CanonicalBookDef | null {
  if (typeof raw === 'number') {
    const idx = Math.trunc(raw) - 1;
    return idx >= 0 && idx < CANONICAL_BOOKS.length ? CANONICAL_BOOKS[idx] : null;
  }
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const idx = Number.parseInt(trimmed, 10) - 1;
    if (idx >= 0 && idx < CANONICAL_BOOKS.length) return CANONICAL_BOOKS[idx];
  }
  const clean = trimmed
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ');
  if (BOOK_LOOKUP.has(clean)) return BOOK_LOOKUP.get(clean) ?? null;
  const compact = clean.replace(/\s+/g, '');
  if (BOOK_LOOKUP.has(compact)) return BOOK_LOOKUP.get(compact) ?? null;
  return null;
}

function cleanVerseText(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<note\b[^>]*>[\s\S]*?<\/note>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(Number.parseInt(h, 16)));
}

function getAttr(attrString: string, names: string[]): string | null {
  for (const name of names) {
    const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i');
    const m = attrString.match(re);
    if (m) return m[2] ?? m[3] ?? '';
  }
  return null;
}

function ensureBookMap(): Map<string, Map<number, Map<number, string>>> {
  return new Map<string, Map<number, Map<number, string>>>();
}

function putVerse(
  store: Map<string, Map<number, Map<number, string>>>,
  bookName: string,
  chapter: number,
  verse: number,
  text: string,
): void {
  const cleaned = cleanVerseText(text);
  if (!cleaned || chapter <= 0 || verse <= 0) return;
  let chapters = store.get(bookName);
  if (!chapters) {
    chapters = new Map();
    store.set(bookName, chapters);
  }
  let verses = chapters.get(chapter);
  if (!verses) {
    verses = new Map();
    chapters.set(chapter, verses);
  }
  const existing = verses.get(verse);
  verses.set(verse, existing ? `${existing} ${cleaned}` : cleaned);
}

function buildDatasetFromStore(
  store: Map<string, Map<number, Map<number, string>>>,
): KjvDataset {
  const books: KjvBook[] = [];
  for (const def of CANONICAL_BOOKS) {
    const chaptersMap = store.get(def.name);
    if (!chaptersMap || chaptersMap.size === 0) continue;
    const maxCh = Math.max(...chaptersMap.keys());
    const chapters: string[][] = [];
    for (let c = 1; c <= maxCh; c++) {
      const versesMap = chaptersMap.get(c);
      if (!versesMap || versesMap.size === 0) {
        chapters.push([]);
        continue;
      }
      const maxV = Math.max(...versesMap.keys());
      const vArr: string[] = [];
      for (let v = 1; v <= maxV; v++) {
        vArr.push(versesMap.get(v) ?? '');
      }
      chapters.push(vArr);
    }
    books.push({ name: def.name, abbr: def.abbr, chapters });
  }
  if (books.length === 0) {
    throw new Error('Parsed Bible dataset contained zero recognized canonical verses.');
  }
  return { books };
}

/**
 * Parses common open XML Bible schemas:
 * - Zefania XML (<BIBLEBOOK bnumber="1" bname="Genesis"><CHAPTER cnumber="1"><VERS vnumber="1">...</VERS>)
 * - Beblia / Holy-Bible-XML (<book number="1"><chapter number="1"><verse number="1">...</verse>)
 * - OSIS XML (<div type="book" osisID="Gen"><chapter osisID="Gen.1"><verse osisID="Gen.1.1">... OR milestone sID/eID)
 */
export function parseBibleXml(xmlRaw: string): KjvDataset {
  const xml = xmlRaw.replace(/^\uFEFF/, '');
  const store = ensureBookMap();

  // 1. OSIS / milestone or container <verse osisID="Gen.1.1">
  if (/<osis\b/i.test(xml) || /\bosisID\s*=/i.test(xml)) {
    // Container <verse osisID="Book.Ch.Vs">text</verse>
    const osisContainerRe = /<verse\b([^>]*\bosisID\s*=\s*["'][^"']+["'][^>]*)>([\s\S]*?)<\/verse>/gi;
    let m: RegExpExecArray | null;
    let osisHits = 0;
    while ((m = osisContainerRe.exec(xml)) !== null) {
      const osisId = getAttr(m[1], ['osisID']);
      if (!osisId) continue;
      const parts = osisId.split(/\s+/)[0].split('.');
      if (parts.length < 3) continue;
      const def = canonicalizeBookDef(parts[0]);
      const ch = Number.parseInt(parts[1], 10);
      const vs = Number.parseInt(parts[2], 10);
      if (def && Number.isFinite(ch) && Number.isFinite(vs)) {
        putVerse(store, def.name, ch, vs, m[2]);
        osisHits++;
      }
    }

    // Milestone OSIS <verse sID="Gen.1.1" osisID="Gen.1.1"/>...<verse eID="Gen.1.1"/>
    if (osisHits === 0) {
      const osisStartRe = /<verse\b([^>]*\bsID\s*=\s*["']([^"']+)["'][^>]*)\/>/gi;
      while ((m = osisStartRe.exec(xml)) !== null) {
        const sId = m[2];
        const osisId = getAttr(m[1], ['osisID']) ?? sId;
        const startIdx = m.index + m[0].length;
        const escapedSid = sId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const endMatch = new RegExp(`<verse\\b[^>]*\\beID\\s*=\\s*["']${escapedSid}["'][^>]*\\/?>`, 'i').exec(
          xml.slice(startIdx, Math.min(xml.length, startIdx + 3000)),
        );
        if (!endMatch) continue;
        const body = xml.slice(startIdx, startIdx + endMatch.index);
        const parts = osisId.split(/\s+/)[0].split('.');
        if (parts.length < 3) continue;
        const def = canonicalizeBookDef(parts[0]);
        const ch = Number.parseInt(parts[1], 10);
        const vs = Number.parseInt(parts[2], 10);
        if (def && Number.isFinite(ch) && Number.isFinite(vs)) {
          putVerse(store, def.name, ch, vs, body);
        }
      }
    }
    if (store.size > 0) return buildDatasetFromStore(store);
  }

  // 2. Zefania (<BIBLEBOOK> / <CHAPTER> / <VERS>) OR Beblia (<book> / <chapter> / <verse>)
  let currentBook: CanonicalBookDef | null = null;
  let currentChapter = 0;

  const tokenRe =
    /<(\/?)(BIBLEBOOK|book|CHAPTER|chapter|VERS|verse)\b([^>]*)>/gi;
  let lastIndex = 0;
  let activeVerseNum = 0;
  let activeVerseStartOffset = -1;
  let tok: RegExpExecArray | null;

  while ((tok = tokenRe.exec(xml)) !== null) {
    const isClose = tok[1] === '/';
    const tag = tok[2].toLowerCase();
    const attrs = tok[3] ?? '';

    if (tag === 'biblebook' || tag === 'book') {
      if (!isClose) {
        const bname = getAttr(attrs, ['bname', 'name', 'bsname', 'title', 'id']);
        const bnum = getAttr(attrs, ['bnumber', 'number', 'num']);
        currentBook =
          (bname ? canonicalizeBookDef(bname) : null) ??
          (bnum ? canonicalizeBookDef(Number.parseInt(bnum, 10)) : null);
        currentChapter = 0;
      } else {
        currentBook = null;
      }
    } else if (tag === 'chapter') {
      if (!isClose) {
        const cnum = getAttr(attrs, ['cnumber', 'number', 'num', 'id']);
        currentChapter = cnum ? Number.parseInt(cnum, 10) : currentChapter + 1;
      }
    } else if (tag === 'vers' || tag === 'verse') {
      if (!isClose) {
        const vnum = getAttr(attrs, ['vnumber', 'number', 'num', 'id']);
        activeVerseNum = vnum ? Number.parseInt(vnum, 10) : 0;
        activeVerseStartOffset = tok.index + tok[0].length;
      } else if (activeVerseStartOffset >= 0 && currentBook && currentChapter > 0 && activeVerseNum > 0) {
        const rawVerseBody = xml.slice(activeVerseStartOffset, tok.index);
        putVerse(store, currentBook.name, currentChapter, activeVerseNum, rawVerseBody);
        activeVerseStartOffset = -1;
      }
    }
    lastIndex = tok.index + tok[0].length;
    void lastIndex;
  }

  return buildDatasetFromStore(store);
}

/**
 * Parses common open JSON Bible schemas:
 * - Native KjvDataset ({ books: [{ name, abbr, chapters: string[][] }] })
 * - thiagobodruk/bible array ([{ abbrev, book/name, chapters: string[][] }])
 * - Object-map by book -> chapter -> verse ({ "Genesis": { "1": { "1": "..." } } })
 * - Flat reference dictionary ({ "Genesis 1:1": "..." })
 */
export function parseBibleJson(jsonInput: string | unknown): KjvDataset {
  const parsed =
    typeof jsonInput === 'string'
      ? (JSON.parse(jsonInput.replace(/^\uFEFF/, '')) as unknown)
      : jsonInput;

  const store = ensureBookMap();

  const ingestChaptersArray = (bookName: string, chaptersVal: unknown): void => {
    if (!Array.isArray(chaptersVal)) return;
    chaptersVal.forEach((chItem, chIdx) => {
      if (Array.isArray(chItem)) {
        chItem.forEach((vText, vIdx) => {
          if (typeof vText === 'string') {
            putVerse(store, bookName, chIdx + 1, vIdx + 1, vText);
          } else if (vText && typeof vText === 'object' && 'text' in vText) {
            const obj = vText as { verse?: number; text?: string };
            putVerse(store, bookName, chIdx + 1, obj.verse ?? vIdx + 1, String(obj.text ?? ''));
          }
        });
      } else if (chItem && typeof chItem === 'object') {
        const chObj = chItem as {
          chapter?: number;
          verses?: Array<{ verse?: number; text?: string }> | Record<string, string>;
        };
        const chNum = Number(chObj.chapter ?? chIdx + 1);
        if (Array.isArray(chObj.verses)) {
          chObj.verses.forEach((v, idx) => {
            putVerse(store, bookName, chNum, Number(v.verse ?? idx + 1), String(v.text ?? ''));
          });
        } else if (chObj.verses && typeof chObj.verses === 'object') {
          for (const [vKey, vVal] of Object.entries(chObj.verses)) {
            putVerse(store, bookName, chNum, Number.parseInt(vKey, 10), String(vVal));
          }
        }
      }
    });
  };

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const root = parsed as Record<string, unknown>;
    if (Array.isArray(root.books)) {
      for (const b of root.books) {
        if (!b || typeof b !== 'object') continue;
        const bo = b as { name?: string; book?: string; abbr?: string; abbrev?: string; chapters?: unknown };
        const def = canonicalizeBookDef(bo.name ?? bo.book ?? bo.abbr ?? bo.abbrev ?? '');
        if (def) ingestChaptersArray(def.name, bo.chapters);
      }
      if (store.size > 0) return buildDatasetFromStore(store);
    }

    // Object map keyed by book name OR flat "Book C:V"
    for (const [key, value] of Object.entries(root)) {
      const flatMatch = key.match(/^(.+?)\s+(\d+):(\d+)$/);
      if (flatMatch && typeof value === 'string') {
        const def = canonicalizeBookDef(flatMatch[1]);
        if (def) {
          putVerse(store, def.name, Number(flatMatch[2]), Number(flatMatch[3]), value);
        }
        continue;
      }

      const def = canonicalizeBookDef(key);
      if (!def || !value || typeof value !== 'object') continue;
      if (Array.isArray(value)) {
        ingestChaptersArray(def.name, value);
      } else {
        for (const [chKey, versesObj] of Object.entries(value as Record<string, unknown>)) {
          const chNum = Number.parseInt(chKey, 10);
          if (!Number.isFinite(chNum) || !versesObj || typeof versesObj !== 'object') continue;
          if (Array.isArray(versesObj)) {
            versesObj.forEach((vt, vi) => putVerse(store, def.name, chNum, vi + 1, String(vt ?? '')));
          } else {
            for (const [vKey, vText] of Object.entries(versesObj as Record<string, unknown>)) {
              putVerse(store, def.name, chNum, Number.parseInt(vKey, 10), String(vText ?? ''));
            }
          }
        }
      }
    }
    if (store.size > 0) return buildDatasetFromStore(store);
  }

  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as {
        name?: string;
        book?: string;
        abbr?: string;
        abbrev?: string;
        chapters?: unknown;
      };
      const def = canonicalizeBookDef(e.name ?? e.book ?? e.abbr ?? e.abbrev ?? '');
      if (def && e.chapters) ingestChaptersArray(def.name, e.chapters);
    }
  }

  return buildDatasetFromStore(store);
}

export function parseBibleFileContent(
  content: string,
  hint?: string,
): { dataset: KjvDataset; format: 'json' | 'xml' } {
  const trimmed = content.replace(/^\uFEFF/, '').trimStart();
  const isXml =
    trimmed.startsWith('<') || (hint?.toLowerCase().endsWith('.xml') ?? false);
  if (isXml) {
    return { dataset: parseBibleXml(content), format: 'xml' };
  }
  return { dataset: parseBibleJson(content), format: 'json' };
}

export async function fetchBibleFromUrl(
  url: string,
  versionId: string,
  name?: string,
): Promise<InstalledBibleVersion> {
  const cleanId = versionId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanId) throw new Error('Enter a short version code (e.g. BBE, ASV, WEB).');
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${res.status}).`);
  }
  const text = await res.text();
  const { dataset, format } = parseBibleFileContent(text, url);
  return {
    id: cleanId,
    name: name?.trim() || `${cleanId} (${dataset.books.length} books)`,
    format,
    sourceUrl: url,
    installedAt: Date.now(),
    dataset,
  };
}

const INDEX_CACHE = new Map<string, KjvIndex>();

export function getInstalledBibleIndex(version: InstalledBibleVersion): KjvIndex {
  const key = `${version.id}@${version.installedAt}`;
  const cached = INDEX_CACHE.get(key);
  if (cached) return cached;
  const built = buildKjvIndex(version.dataset);
  INDEX_CACHE.set(key, built);
  return built;
}

export function resolveScriptureVerses(opts: {
  kjv: KjvIndex | null;
  installedBibles: InstalledBibleVersion[];
  preferredVersion?: string;
  book: string;
  chapter: number;
  verseStart: number;
  verseEnd: number;
  spokenFallbackText?: string;
}): {
  verses: Array<{ verse: number; text: string }>;
  resolvedVersion: string;
  matchedFromLibrary: boolean;
} {
  const pref = (opts.preferredVersion ?? 'KJV').trim().toUpperCase();
  const prefCode = pref.replace(/[^A-Z0-9]/g, '');
  const matchedInstalled = opts.installedBibles.find(
    (b) =>
      b.id.toUpperCase() === pref ||
      b.name.toUpperCase() === pref ||
      (prefCode !== '' && b.id.toUpperCase().replace(/[^A-Z0-9]/g, '') === prefCode),
  );

  if (matchedInstalled) {
    const idx = getInstalledBibleIndex(matchedInstalled);
    const verses = idx.getVersesRange(opts.book, opts.chapter, opts.verseStart, opts.verseEnd);
    if (verses.length > 0) {
      return {
        verses,
        resolvedVersion: matchedInstalled.id,
        matchedFromLibrary: true,
      };
    }
  }

  if (opts.kjv) {
    const kjvVerses = opts.kjv.getVersesRange(
      opts.book,
      opts.chapter,
      opts.verseStart,
      opts.verseEnd,
    );
    if (kjvVerses.length > 0) {
      return {
        verses: kjvVerses,
        resolvedVersion: pref && pref !== 'SPOKEN' && pref !== 'KJV' ? 'KJV' : 'KJV',
        matchedFromLibrary: true,
      };
    }
  }

  // Fallback to any installed translation if bundled KJV is unavailable
  for (const bible of opts.installedBibles) {
    const idx = getInstalledBibleIndex(bible);
    const verses = idx.getVersesRange(opts.book, opts.chapter, opts.verseStart, opts.verseEnd);
    if (verses.length > 0) {
      return {
        verses,
        resolvedVersion: bible.id,
        matchedFromLibrary: true,
      };
    }
  }

  return {
    verses: opts.spokenFallbackText
      ? [{ verse: opts.verseStart, text: opts.spokenFallbackText }]
      : [],
    resolvedVersion: 'Spoken Words',
    matchedFromLibrary: false,
  };
}
