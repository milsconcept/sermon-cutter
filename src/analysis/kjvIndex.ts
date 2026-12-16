export interface KjvBook {
  name: string;
  abbr: string;
  chapters: string[][];
}

export interface KjvDataset {
  books: KjvBook[];
}

export interface KjvVerseEntry {
  book: string;
  bookIdx: number;
  chapter: number;
  verse: number;
  text: string;
  contentTokens: string[];
}

export interface KjvIndex {
  books: KjvBook[];
  bookByName: Map<string, number>;
  verses: KjvVerseEntry[];
  ngramMap: Map<string, number[]>;
  getVerse: (book: string, chapter: number, verse: number) => KjvVerseEntry | null;
  getVersesRange: (
    book: string,
    chapter: number,
    verseStart: number,
    verseEnd: number,
  ) => Array<{ verse: number; text: string }>;
}

const STOPWORDS = new Set([
  'the', 'and', 'of', 'to', 'in', 'a', 'an', 'that', 'is', 'was', 'for', 'it',
  'he', 'his', 'him', 'they', 'them', 'be', 'with', 'not', 'unto', 'shall', 'but',
  'by', 'from', 'as', 'are', 'were', 'all', 'which', 'who', 'ye', 'you', 'your',
  'my', 'me', 'i', 'we', 'our', 'us', 'thy', 'thee', 'thou', 'hath', 'have', 'had',
  'has', 'on', 'at', 'or', 'so', 'if', 'o', 'oh', 'also', 'there', 'this', 'then',
  'when', 'said', 'saith', 'saying', 'came', 'come', 'into', 'out', 'up', 'down',
  'upon', 'over', 'no', 'nor', 'will', 'would', 'behold', 'verily',
]);

const NORMALIZE_MAP: Record<string, string> = {
  unto: 'to',
  hath: 'has',
  hast: 'have',
  ye: 'you',
  thee: 'you',
  thou: 'you',
  thy: 'your',
  thine: 'your',
  shalt: 'shall',
  wilt: 'will',
  doth: 'does',
  dost: 'do',
  saith: 'says',
  spake: 'spoke',
  begat: 'beget',
  beget: 'became',
  became: 'became',
  wrought: 'made',
  hid: 'hidden',
  hidden: 'hidden',
  frame: 'substance',
  frames: 'substance',
  likeness: 'darkness',
  skiffle: 'skilfully',
  skiffly: 'skilfully',
  skillfully: 'skilfully',
  skilfully: 'skilfully',
  drains: 'trains',
  lord: 'god',
  jehovah: 'god',
  oh: 'o',
};

export function normalizeWordForScripture(w: string): string {
  const clean = w
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]/g, '');
  if (!clean) return '';
  return NORMALIZE_MAP[clean] ?? clean;
}

/** True for small common words ("the", "and", "unto"…) that say nothing about which verse it is. */
export function isScriptureStopword(normalizedWord: string): boolean {
  return STOPWORDS.has(normalizedWord);
}

export function extractContentTokens(text: string): string[] {
  return text
    .split(/\s+/)
    .map((w) => w.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]/g, ''))
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    .map((w) => NORMALIZE_MAP[w] ?? w);
}

export const AMBIGUOUS_BOOKS = new Set([
  'job',
  'mark',
  'acts',
  'may',
  'james',
  'titus',
  'judges',
  'numbers',
  'joel',
  'amos',
  'john',
  'ruth',
  'luke',
  'peter',
  'jude',
  'kings',
  'chronicles',
]);

const EXTRA_ALIASES: Record<string, string> = {
  gen: 'Genesis',
  ex: 'Exodus',
  exod: 'Exodus',
  lev: 'Leviticus',
  num: 'Numbers',
  deut: 'Deuteronomy',
  josh: 'Joshua',
  judg: 'Judges',
  '1 sam': '1 Samuel',
  '1st samuel': '1 Samuel',
  'first samuel': '1 Samuel',
  '2 sam': '2 Samuel',
  '2nd samuel': '2 Samuel',
  'second samuel': '2 Samuel',
  '1 kings': '1 Kings',
  'first kings': '1 Kings',
  '1st kings': '1 Kings',
  '2 kings': '2 Kings',
  'second kings': '2 Kings',
  '2nd kings': '2 Kings',
  '1 chronicles': '1 Chronicles',
  'first chronicles': '1 Chronicles',
  '2 chronicles': '2 Chronicles',
  'second chronicles': '2 Chronicles',
  neh: 'Nehemiah',
  esth: 'Esther',
  psalm: 'Psalms',
  psalms: 'Psalms',
  ps: 'Psalms',
  sam: 'Psalms',
  salm: 'Psalms',
  prov: 'Proverbs',
  eccl: 'Ecclesiastes',
  eccles: 'Ecclesiastes',
  'song of solomon': 'Song of Solomon',
  'songs of solomon': 'Song of Solomon',
  'song of songs': 'Song of Solomon',
  isa: 'Isaiah',
  jer: 'Jeremiah',
  lam: 'Lamentations',
  ezek: 'Ezekiel',
  dan: 'Daniel',
  hos: 'Hosea',
  obad: 'Obadiah',
  mic: 'Micah',
  nah: 'Nahum',
  hab: 'Habakkuk',
  zeph: 'Zephaniah',
  hag: 'Haggai',
  zech: 'Zechariah',
  mal: 'Malachi',
  matt: 'Matthew',
  matthew: 'Matthew',
  rom: 'Romans',
  '1 corinthians': '1 Corinthians',
  'first corinthians': '1 Corinthians',
  '1st corinthians': '1 Corinthians',
  '2 corinthians': '2 Corinthians',
  'second corinthians': '2 Corinthians',
  '2nd corinthians': '2 Corinthians',
  gal: 'Galatians',
  eph: 'Ephesians',
  phil: 'Philippians',
  philipian: 'Philippians',
  philippians: 'Philippians',
  col: 'Colossians',
  '1 thessalonians': '1 Thessalonians',
  'first thessalonians': '1 Thessalonians',
  '2 thessalonians': '2 Thessalonians',
  'second thessalonians': '2 Thessalonians',
  '1 timothy': '1 Timothy',
  'first timothy': '1 Timothy',
  '1st timothy': '1 Timothy',
  '2 timothy': '2 Timothy',
  'second timothy': '2 Timothy',
  '2nd timothy': '2 Timothy',
  philem: 'Philemon',
  heb: 'Hebrews',
  jas: 'James',
  '1 peter': '1 Peter',
  'first peter': '1 Peter',
  '1st peter': '1 Peter',
  '2 peter': '2 Peter',
  'second peter': '2 Peter',
  '2nd peter': '2 Peter',
  '1 john': '1 John',
  'first john': '1 John',
  '1st john': '1 John',
  '2 john': '2 John',
  'second john': '2 John',
  '2nd john': '2 John',
  '3 john': '3 John',
  'third john': '3 John',
  '3rd john': '3 John',
  rev: 'Revelation',
  revelations: 'Revelation',
};

let cachedIndex: KjvIndex | null = null;

export function buildKjvIndex(dataset: KjvDataset): KjvIndex {
  const bookByName = new Map<string, number>();
  const verses: KjvVerseEntry[] = [];
  const ngramMap = new Map<string, number[]>();

  dataset.books.forEach((book, bookIdx) => {
    bookByName.set(book.name.toLowerCase(), bookIdx);
    bookByName.set(book.abbr.toLowerCase(), bookIdx);

    book.chapters.forEach((chVerses, chIdx) => {
      const chapter = chIdx + 1;
      chVerses.forEach((text, vIdx) => {
        const verse = vIdx + 1;
        const contentTokens = extractContentTokens(text);
        const entryIdx = verses.length;
        verses.push({
          book: book.name,
          bookIdx,
          chapter,
          verse,
          text,
          contentTokens,
        });

        // Index 4-grams of content words for fast unreferenced quotation detection
        for (let i = 0; i <= contentTokens.length - 4; i++) {
          const gram = `${contentTokens[i]}|${contentTokens[i + 1]}|${contentTokens[i + 2]}|${contentTokens[i + 3]}`;
          let arr = ngramMap.get(gram);
          if (!arr) {
            arr = [];
            ngramMap.set(gram, arr);
          }
          if (arr.length < 16) arr.push(entryIdx);
        }
      });
    });
  });

  for (const [alias, canonical] of Object.entries(EXTRA_ALIASES)) {
    const idx = bookByName.get(canonical.toLowerCase());
    if (idx !== undefined) bookByName.set(alias.toLowerCase(), idx);
  }

  const getVerse = (book: string, chapter: number, verse: number): KjvVerseEntry | null => {
    const bIdx = bookByName.get(book.toLowerCase());
    if (bIdx === undefined) return null;
    const ch = dataset.books[bIdx]?.chapters[chapter - 1];
    if (!ch) return null;
    const text = ch[verse - 1];
    if (!text) return null;
    return {
      book: dataset.books[bIdx].name,
      bookIdx: bIdx,
      chapter,
      verse,
      text,
      contentTokens: extractContentTokens(text),
    };
  };

  const getVersesRange = (
    book: string,
    chapter: number,
    verseStart: number,
    verseEnd: number,
  ): Array<{ verse: number; text: string }> => {
    const bIdx = bookByName.get(book.toLowerCase());
    if (bIdx === undefined) return [];
    const ch = dataset.books[bIdx]?.chapters[chapter - 1];
    if (!ch) return [];
    const start = Math.max(1, verseStart);
    const end = Math.min(ch.length, Math.max(start, verseEnd));
    const res: Array<{ verse: number; text: string }> = [];
    for (let v = start; v <= end; v++) {
      res.push({ verse: v, text: ch[v - 1] });
    }
    return res;
  };

  return {
    books: dataset.books,
    bookByName,
    verses,
    ngramMap,
    getVerse,
    getVersesRange,
  };
}

export async function loadKjvIndex(): Promise<KjvIndex> {
  if (cachedIndex) return cachedIndex;
  const res = await fetch('/data/kjv.json');
  if (!res.ok) {
    throw new Error('Failed to load bundled KJV dataset');
  }
  const dataset = (await res.json()) as KjvDataset;
  cachedIndex = buildKjvIndex(dataset);
  return cachedIndex;
}

export function setCachedKjvIndex(index: KjvIndex): void {
  cachedIndex = index;
}

export function resolveBookAlias(phrase: string): string | null {
  if (!cachedIndex) return null;
  const key = phrase.toLowerCase().replace(/\s+/g, ' ').trim();
  const idx = cachedIndex.bookByName.get(key);
  return idx !== undefined ? cachedIndex.books[idx].name : null;
}

/**
 * Fallback fetch via public Bible API only if bundled KJV fails.
 */
export async function fetchBibleApiFallback(reference: string): Promise<string | null> {
  try {
    const res = await fetch(`https://bible-api.com/${encodeURIComponent(reference)}?translation=kjv`);
    if (!res.ok) return null;
    const data = (await res.json()) as { text?: string };
    return data.text?.trim() || null;
  } catch {
    return null;
  }
}
