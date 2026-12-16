import type {
  Clip,
  ScripturePayload,
  ScriptureReadSpan,
  VerseTimingSpan,
  WordToken,
} from '../types/project';
import {
  AMBIGUOUS_BOOKS,
  extractContentTokens,
  type KjvIndex,
  normalizeWordForScripture,
} from './kjvIndex';
import { computeMismatchScore, findBestVerseReadSpan } from './fuzzyAlign';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  first: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

function parseSpokenInteger(
  words: WordToken[],
  startIdx: number,
): { value: number; nextIdx: number } | null {
  if (startIdx >= words.length) return null;
  let i = startIdx;
  if (words[i].clean === 'number') i++;
  if (i >= words.length) return null;

  const tok = words[i].clean;
  if (/^\d+$/.test(tok)) {
    return { value: Number(tok), nextIdx: i + 1 };
  }

  const first = NUMBER_WORDS[tok];
  if (first === undefined) return null;
  i++;

  if (i < words.length && words[i].clean === 'hundred') {
    let val = first * 100;
    i++;
    if (i < words.length && words[i].clean === 'and') i++;
    const tail = parseSpokenInteger(words, i);
    if (tail && tail.value < 100) {
      val += tail.value;
      return { value: val, nextIdx: tail.nextIdx };
    }
    return { value: val, nextIdx: i };
  }

  // "one thirty nine" -> 139
  if (first >= 1 && first <= 9 && i < words.length) {
    const second = NUMBER_WORDS[words[i].clean];
    if (second !== undefined && second >= 20 && second <= 90) {
      let val = first * 100 + second;
      i++;
      if (i < words.length) {
        const third = NUMBER_WORDS[words[i].clean];
        if (third !== undefined && third >= 1 && third <= 9) {
          val += third;
          i++;
        }
      }
      return { value: val, nextIdx: i };
    }
  }

  // "thirty nine" -> 39
  if (first >= 20 && first <= 90 && i < words.length) {
    const ones = NUMBER_WORDS[words[i].clean];
    if (ones !== undefined && ones >= 1 && ones <= 9) {
      return { value: first + ones, nextIdx: i + 1 };
    }
  }

  return { value: first, nextIdx: i };
}

function parseChapterAndVerse(
  words: WordToken[],
  startIdx: number,
  maxChapters: number,
): {
  chapter: number;
  verseStart: number | null;
  verseEnd: number | null;
  consumedTo: number;
} | null {
  let i = startIdx;
  if (i >= words.length) return null;

  const colonMatch = words[i].text.match(/^(\d+):(\d+)(?:[-–](\d+))?/);
  if (colonMatch) {
    const ch = Number(colonMatch[1]);
    const vs = Number(colonMatch[2]);
    const ve = colonMatch[3] ? Number(colonMatch[3]) : vs;
    if (ch >= 1 && ch <= maxChapters) {
      return { chapter: ch, verseStart: vs, verseEnd: ve, consumedTo: i + 1 };
    }
  }

  const hasChapterWord = words[i].clean === 'chapter';
  if (hasChapterWord) i++;

  const chParsed = parseSpokenInteger(words, i);
  if (!chParsed || chParsed.value < 1 || chParsed.value > maxChapters) return null;
  const chapter = chParsed.value;
  i = chParsed.nextIdx;

  if (
    i < words.length &&
    (words[i].clean === 'verse' || words[i].clean === 'verses' || words[i].clean === 'v')
  ) {
    i++;
    const vStart = parseSpokenInteger(words, i);
    if (!vStart) return { chapter, verseStart: null, verseEnd: null, consumedTo: i };
    i = vStart.nextIdx;

    let verseEnd = vStart.value;
    if (
      i < words.length &&
      (words[i].clean === 'and' || words[i].clean === 'to' || words[i].clean === 'through')
    ) {
      const vEnd = parseSpokenInteger(words, i + 1);
      if (vEnd && vEnd.value > vStart.value && vEnd.value <= vStart.value + 30) {
        verseEnd = vEnd.value;
        i = vEnd.nextIdx;
      }
    }
    return { chapter, verseStart: vStart.value, verseEnd, consumedTo: i };
  }

  return { chapter, verseStart: null, verseEnd: null, consumedTo: i };
}

function detectVersionHint(words: WordToken[], centerIdx: number): string | null {
  const start = Math.max(0, centerIdx - 8);
  const end = Math.min(words.length - 1, centerIdx + 12);
  const phrase = words
    .slice(start, end + 1)
    .map((w) => w.clean)
    .join(' ');
  if (/\b(nkjv|new king james)\b/.test(phrase)) return 'NKJV';
  if (/\b(kjv|king james)\b/.test(phrase)) return 'KJV';
  if (/\b(niv|new international)\b/.test(phrase)) return 'NIV';
  if (/\b(amplified|amp)\b/.test(phrase)) return 'AMP';
  if (/\b(nlt|new living)\b/.test(phrase)) return 'NLT';
  if (/\b(esv|english standard)\b/.test(phrase)) return 'ESV';
  if (/\b(the message|message translation)\b/.test(phrase)) return 'MSG';
  return null;
}

const FRAMING_BEFORE = new Set([
  'book',
  'gospel',
  'epistle',
  'letter',
  'read',
  'reading',
  'open',
  'turn',
  'turning',
  'quoted',
  'written',
]);

interface RawCitation {
  book: string;
  chapter: number;
  verseStart: number | null;
  verseEnd: number | null;
  namedAtWordIndex: number;
  endTokenIdx: number;
  version: string | null;
  isVerseJump?: boolean;
}

function scanNamedCitations(words: WordToken[], kjv: KjvIndex): RawCitation[] {
  const citations: RawCitation[] = [];
  let activeContext: {
    book: string;
    chapter: number;
    lastVerse: number;
    time: number;
  } | null = null;

  for (let i = 0; i < words.length; i++) {
    if (activeContext && words[i].start - activeContext.time > 480) {
      activeContext = null;
    }

    // 1. "John to verse 12" ASR typo for "jump to verse 12" inside an active chapter
    if (
      activeContext &&
      words[i].clean === 'john' &&
      words[i + 1]?.clean === 'to' &&
      (words[i + 2]?.clean === 'verse' || words[i + 2]?.clean === 'verses')
    ) {
      const vParsed = parseSpokenInteger(words, i + 3);
      if (vParsed) {
        citations.push({
          book: activeContext.book,
          chapter: activeContext.chapter,
          verseStart: vParsed.value,
          verseEnd: vParsed.value,
          namedAtWordIndex: i,
          endTokenIdx: vParsed.nextIdx,
          version: detectVersionHint(words, i),
          isVerseJump: true,
        });
        activeContext.lastVerse = vParsed.value;
        activeContext.time = words[i].start;
        i = vParsed.nextIdx - 1;
        continue;
      }
    }

    // 2. "next verse" while inside an active chapter (e.g. "Look at the next verse" -> Psalm 139:16)
    if (
      activeContext &&
      words[i].clean === 'next' &&
      words[i + 1]?.clean === 'verse'
    ) {
      // Only treat "next verse" as a new citation if we don't immediately name a number ("next verse, verse 14")
      const followedByExplicitVerse =
        words[i + 2]?.clean === 'verse' || words[i + 2]?.clean === 'verses';
      if (!followedByExplicitVerse) {
        const nextV = activeContext.lastVerse + 1;
        if (kjv.getVerse(activeContext.book, activeContext.chapter, nextV)) {
          citations.push({
            book: activeContext.book,
            chapter: activeContext.chapter,
            verseStart: nextV,
            verseEnd: nextV,
            namedAtWordIndex: i,
            endTokenIdx: i + 2,
            version: null,
            isVerseJump: true,
          });
          activeContext.lastVerse = nextV;
          activeContext.time = words[i].start;
          i += 1;
          continue;
        }
      }
    }

    // 3. Explicit multi-word or single-word Bible book names
    let matchedBook: string | null = null;
    let bookTokenCount = 0;

    for (const len of [3, 2, 1]) {
      if (i + len > words.length) continue;
      const phrase = words
        .slice(i, i + len)
        .map((w) => w.clean)
        .join(' ');
      const bIdx = kjv.bookByName.get(phrase);
      if (bIdx !== undefined) {
        matchedBook = kjv.books[bIdx].name;
        bookTokenCount = len;
        break;
      }
    }

    if (matchedBook) {
      const bIdx = kjv.bookByName.get(matchedBook.toLowerCase())!;
      const maxChapters = kjv.books[bIdx].chapters.length;
      const rawMatchedPhrase = words
        .slice(i, i + bookTokenCount)
        .map((w) => w.clean)
        .join(' ');

      const isAmbiguous = AMBIGUOUS_BOOKS.has(rawMatchedPhrase);
      const hasBeforeFraming = words
        .slice(Math.max(0, i - 4), i)
        .some((w) => FRAMING_BEFORE.has(w.clean));

      const afterIdx = i + bookTokenCount;
      const cv = parseChapterAndVerse(words, afterIdx, maxChapters);
      const explicitChapterOrVerseAfter =
        words[afterIdx]?.clean === 'chapter' ||
        words[afterIdx + 1]?.clean === 'verse' ||
        words[afterIdx + 2]?.clean === 'verse' ||
        /^\d+:\d+/.test(words[afterIdx]?.text ?? '');

      if (cv && (!isAmbiguous || hasBeforeFraming || explicitChapterOrVerseAfter)) {
        citations.push({
          book: matchedBook,
          chapter: cv.chapter,
          verseStart: cv.verseStart,
          verseEnd: cv.verseEnd,
          namedAtWordIndex: i,
          endTokenIdx: cv.consumedTo,
          version: detectVersionHint(words, i),
        });
        activeContext = {
          book: matchedBook,
          chapter: cv.chapter,
          lastVerse: cv.verseStart ?? 1,
          time: words[i].start,
        };
        i = cv.consumedTo - 1;
        continue;
      }
    }

    // 4. Chapter > 52 + "verse X" (only Psalms has chapters 53..150)
    const bigCh = parseSpokenInteger(words, i);
    if (
      bigCh &&
      bigCh.value >= 53 &&
      bigCh.value <= 150 &&
      (words[bigCh.nextIdx]?.clean === 'verse' || words[bigCh.nextIdx]?.clean === 'verses')
    ) {
      const cv = parseChapterAndVerse(words, i, 150);
      if (cv) {
        citations.push({
          book: 'Psalms',
          chapter: cv.chapter,
          verseStart: cv.verseStart,
          verseEnd: cv.verseEnd,
          namedAtWordIndex: i,
          endTokenIdx: cv.consumedTo,
          version: detectVersionHint(words, i),
        });
        activeContext = {
          book: 'Psalms',
          chapter: cv.chapter,
          lastVerse: cv.verseStart ?? 1,
          time: words[i].start,
        };
        i = cv.consumedTo - 1;
        continue;
      }
    }

    // 5. Explicit in-chapter "verse X" (e.g. "Verse 14", or "Verse two" while reading ch 1)
    if (activeContext && (words[i].clean === 'verse' || words[i].clean === 'verses')) {
      const vParsed = parseSpokenInteger(words, i + 1);
      if (vParsed && vParsed.value >= 1 && vParsed.value <= 176) {
        let vEnd = vParsed.value;
        let nextI = vParsed.nextIdx;
        if (words[nextI]?.clean === 'and' || words[nextI]?.clean === 'to') {
          const ve = parseSpokenInteger(words, nextI + 1);
          if (ve && ve.value > vParsed.value && ve.value <= vParsed.value + 20) {
            vEnd = ve.value;
            nextI = ve.nextIdx;
          }
        }
        citations.push({
          book: activeContext.book,
          chapter: activeContext.chapter,
          verseStart: vParsed.value,
          verseEnd: vEnd,
          namedAtWordIndex: i,
          endTokenIdx: nextI,
          version: null,
          isVerseJump: true,
        });
        activeContext.lastVerse = vEnd;
        activeContext.time = words[i].start;
        i = nextI - 1;
      }
    }
  }

  // Deduplicate repeated announcements of the same citation, WITHOUT erasing verse 1 when "Verse two" is read mid-passage
  const merged: RawCitation[] = [];
  for (const c of citations) {
    const prev = merged.at(-1);
    if (
      prev &&
      prev.book === c.book &&
      prev.chapter === c.chapter &&
      words[c.namedAtWordIndex].start - words[prev.namedAtWordIndex].start < 40
    ) {
      if (prev.verseStart === null && c.verseStart !== null) {
        if (c.namedAtWordIndex - prev.endTokenIdx <= 6 || c.verseStart === 1) {
          prev.verseStart = c.verseStart;
          prev.verseEnd = c.verseEnd;
          prev.endTokenIdx = c.endTokenIdx;
          continue;
        }
        // Reading already began from verse 1, and "Verse two" is just an inline marker inside the chapter read!
        if (c.verseStart <= 4) {
          continue;
        }
      }
      if (prev.verseStart === c.verseStart && prev.verseEnd === c.verseEnd) {
        prev.endTokenIdx = Math.max(prev.endTokenIdx, c.endTokenIdx);
        continue;
      }
    }
    merged.push({ ...c });
  }

  return merged;
}

/** A pause in the reading longer than this (speaker explaining) hides the card until reading resumes. */
export const SCRIPTURE_SHOW_GAP_SEC = 8;
const SHOW_GAP_SEC = SCRIPTURE_SHOW_GAP_SEC;

function formatRef(book: string, chapter: number, vs: number, ve: number): string {
  const displayBook = book === 'Psalms' ? 'Psalm' : book;
  return ve > vs ? `${displayBook} ${chapter}:${vs}–${ve}` : `${displayBook} ${chapter}:${vs}`;
}

function searchMisattributionTarget(
  words: WordToken[],
  fromWord: number,
  book: string,
  chapter: number,
  verseStart: number,
  kjv: KjvIndex,
): {
  book: string;
  chapter: number;
  verse: number;
  score: number;
  match: { startWord: number; endWord: number };
} | null {
  const sampleEnd = Math.min(words.length - 1, fromWord + 30);
  const sampleText = words
    .slice(fromWord, sampleEnd + 1)
    .map((w) => w.text)
    .join(' ');
  const tokens = extractContentTokens(sampleText);
  if (tokens.length < 4) return null;

  const candidateScore = new Map<number, number>();
  for (let i = 0; i <= tokens.length - 4; i++) {
    const gram = `${tokens[i]}|${tokens[i + 1]}|${tokens[i + 2]}|${tokens[i + 3]}`;
    const hits = kjv.ngramMap.get(gram);
    if (!hits) continue;
    for (const vIdx of hits) {
      const vEntry = kjv.verses[vIdx];
      const bonus = vEntry.book === book ? 2 : 1;
      candidateScore.set(vIdx, (candidateScore.get(vIdx) ?? 0) + bonus);
    }
  }

  const ranked = [...candidateScore.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 12);

  for (const [vIdx] of ranked) {
    const vEntry = kjv.verses[vIdx];
    if (vEntry.book === book && vEntry.chapter === chapter && vEntry.verse === verseStart) {
      continue;
    }
    const aligned = findBestVerseReadSpan(words, fromWord, sampleEnd, vEntry.text);
    if (aligned && aligned.score >= 0.55) {
      return {
        book: vEntry.book,
        chapter: vEntry.chapter,
        verse: vEntry.verse,
        score: aligned.score,
        match: aligned,
      };
    }
  }

  const bookObj = kjv.books[kjv.bookByName.get(book.toLowerCase()) ?? -1];
  if (!bookObj) return null;
  const sampleSet = new Set(tokens);
  for (let cIdx = 0; cIdx < bookObj.chapters.length; cIdx++) {
    const ch = bookObj.chapters[cIdx];
    for (let vIdx = 0; vIdx < ch.length; vIdx++) {
      if (cIdx + 1 === chapter && vIdx + 1 === verseStart) continue;
      const vTokens = extractContentTokens(ch[vIdx]);
      let overlap = 0;
      for (const vt of vTokens) {
        if (sampleSet.has(vt)) overlap++;
      }
      if (overlap < Math.min(3, Math.max(2, vTokens.length))) continue;
      const aligned = findBestVerseReadSpan(words, fromWord, sampleEnd, ch[vIdx]);
      if (aligned && aligned.score >= 0.58) {
        return {
          book,
          chapter: cIdx + 1,
          verse: vIdx + 1,
          score: aligned.score,
          match: aligned,
        };
      }
    }
  }

  return null;
}

/**
 * Detects every Bible reference (named citations, read spans, verse sub-ranges,
 * mid-reading re-reads, misattributions, named-not-read warnings, and unreferenced quotes).
 */
export function detectScripturesDeterministic(
  words: WordToken[],
  kjv: KjvIndex,
  range?: { start: number; end: number },
  wordSyncDefault = true,
): Clip[] {
  if (words.length === 0) return [];
  const citations = scanNamedCitations(words, kjv);
  const clips: Clip[] = [];
  const coveredWords = new Uint8Array(words.length);

  const markCovered = (a: number, b: number) => {
    for (let k = Math.max(0, a); k <= Math.min(words.length - 1, b); k++) {
      coveredWords[k] = 1;
    }
  };

  for (let idx = 0; idx < citations.length; idx++) {
    const cit = citations[idx];
    const citTime = words[cit.namedAtWordIndex].start;
    if (range && (citTime < range.start - 15 || citTime > range.end + 15)) continue;

    // Look ahead up to next citation (if different verse/chapter) or +260s
    const nextCit = citations[idx + 1];
    const nextCitTime = nextCit ? words[nextCit.namedAtWordIndex].start : words[words.length - 1].end;
    const maxSearchTime = Math.min(nextCitTime, citTime + 260);
    let searchEndIdx = cit.endTokenIdx;
    while (searchEndIdx < words.length - 1 && words[searchEndIdx].start <= maxSearchTime) {
      searchEndIdx++;
    }

    let startVerse = cit.verseStart ?? 1;
    let endVerse = cit.verseEnd ?? startVerse;

    const readSpans: ScriptureReadSpan[] = [];
    const verseSpansFound: VerseTimingSpan[] = [];
    let misattribution: ScripturePayload['misattribution'] = null;
    let namedWithoutReading = false;

    if (cit.verseStart === null) {
      // Chapter-level citation: match sequential verses from v.1 onward
      let cursor = cit.endTokenIdx;
      const chVerses = kjv.getVersesRange(cit.book, cit.chapter, 1, 60);
      for (const cv of chVerses) {
        const m = findBestVerseReadSpan(
          words,
          cursor,
          Math.min(searchEndIdx, cursor + 65),
          cv.text,
        );
        // Only the chapter was named, so any of its verses could match: a passing phrase isn't enough
        if (!m || m.score < 0.5) {
          if (verseSpansFound.length > 0) break;
          continue;
        }
        verseSpansFound.push({
          verse: cv.verse,
          startWord: m.startWord,
          endWord: m.endWord,
          startTime: words[m.startWord].start,
          endTime: words[m.endWord].end,
        });
        endVerse = cv.verse;
        cursor = m.endWord + 1;
      }
      if (verseSpansFound.length > 0) {
        startVerse = verseSpansFound[0].verse;
      } else {
        namedWithoutReading = true;
      }
    } else {
      const targetVerses = kjv.getVersesRange(cit.book, cit.chapter, startVerse, endVerse);
      let cursor = cit.endTokenIdx;

      for (const tv of targetVerses) {
        const m1 = findBestVerseReadSpan(words, cursor, searchEndIdx, tv.text);
        const minScore =
          m1 && words[m1.startWord].start - citTime > 45 ? 0.5 : 0.36;
        if (m1 && m1.score >= minScore) {
          verseSpansFound.push({
            verse: tv.verse,
            startWord: m1.startWord,
            endWord: m1.endWord,
            startTime: words[m1.startWord].start,
            endTime: words[m1.endWord].end,
          });
          // Check for re-reads or resumed portions of the same verse after commentary pauses
          let reCursor = m1.endWord + 1;
          while (reCursor < searchEndIdx) {
            const mRepeat = findBestVerseReadSpan(words, reCursor, searchEndIdx, tv.text);
            if (!mRepeat || mRepeat.score < 0.48) break;
            verseSpansFound.push({
              verse: tv.verse,
              startWord: mRepeat.startWord,
              endWord: mRepeat.endWord,
              startTime: words[mRepeat.startWord].start,
              endTime: words[mRepeat.endWord].end,
            });
            reCursor = mRepeat.endWord + 1;
          }
          cursor = m1.endWord + 1;
        }
      }

      // If speaker continues reading subsequent sequential verses (even across commentary pauses up to ~25s), absorb them
      if (verseSpansFound.length > 0) {
        let probeV = endVerse + 1;
        let lastEndWord = Math.max(...verseSpansFound.map((v) => v.endWord));
        while (probeV <= endVerse + 5) {
          if (
            nextCit &&
            nextCit.book === cit.book &&
            nextCit.chapter === cit.chapter &&
            nextCit.verseStart === probeV
          ) {
            break;
          }
          const nextVEntry = kjv.getVerse(cit.book, cit.chapter, probeV);
          if (!nextVEntry) break;
          // Probe immediate continuation first so a stronger later re-read never shadows an immediate read
          const immediateEnd = Math.min(searchEndIdx, lastEndWord + 40);
          let mCont = findBestVerseReadSpan(words, lastEndWord + 1, immediateEnd, nextVEntry.text);
          if (!mCont || words[mCont.startWord].start - words[lastEndWord].end > 5) {
            const pausedEnd = Math.min(searchEndIdx, lastEndWord + 95);
            const mPaused = findBestVerseReadSpan(words, lastEndWord + 1, pausedEnd, nextVEntry.text);
            if (
              mPaused &&
              words[mPaused.startWord].start - words[lastEndWord].end <= 22 &&
              mPaused.score >= 0.45
            ) {
              mCont = mPaused;
            }
          }
          if (!mCont) break;
          const contGap = words[mCont.startWord].start - words[lastEndWord].end;
          if (contGap > 22 || (contGap > 5 && mCont.score < 0.45)) break;

          verseSpansFound.push({
            verse: probeV,
            startWord: mCont.startWord,
            endWord: mCont.endWord,
            startTime: words[mCont.startWord].start,
            endTime: words[mCont.endWord].end,
          });
          // Also catch re-reads / resumed portions of the continued verse
          let reCursor = mCont.endWord + 1;
          while (reCursor < searchEndIdx) {
            const mRepeat = findBestVerseReadSpan(words, reCursor, searchEndIdx, nextVEntry.text);
            if (!mRepeat) break;
            verseSpansFound.push({
              verse: probeV,
              startWord: mRepeat.startWord,
              endWord: mRepeat.endWord,
              startTime: words[mRepeat.startWord].start,
              endTime: words[mRepeat.endWord].end,
            });
            reCursor = mRepeat.endWord + 1;
          }
          endVerse = probeV;
          lastEndWord = mCont.endWord;
          probeV++;
        }
      }

      // If named verse didn't align at all, check for Misattribution
      if (verseSpansFound.length === 0) {
        const mis = searchMisattributionTarget(
          words,
          cit.endTokenIdx,
          cit.book,
          cit.chapter,
          startVerse,
          kjv,
        );
        if (mis) {
          const spokenRef = formatRef(cit.book, cit.chapter, startVerse, endVerse);
          const actualRef = formatRef(mis.book, mis.chapter, mis.verse, mis.verse);
          misattribution = {
            spokenRef,
            actualRef,
            actualBook: mis.book,
            actualChapter: mis.chapter,
            actualVerseStart: mis.verse,
            actualVerseEnd: mis.verse,
            confidence: Number(mis.score.toFixed(2)),
          };
          verseSpansFound.push({
            verse: mis.verse,
            startWord: mis.match.startWord,
            endWord: mis.match.endWord,
            startTime: words[mis.match.startWord].start,
            endTime: words[mis.match.endWord].end,
          });
        } else {
          namedWithoutReading = true;
        }
      }
    }

    // Group contiguous verseSpansFound (gap <= 5s) into distinct ReadSpans
    const sortedVerses = verseSpansFound.toSorted((a, b) => a.startWord - b.startWord);
    for (const vs of sortedVerses) {
      const prev = readSpans.at(-1);
      if (prev && vs.startTime - prev.endTime <= 5) {
        prev.endWord = Math.max(prev.endWord, vs.endWord);
        prev.endTime = Math.max(prev.endTime, vs.endTime);
        prev.verses.push(vs);
      } else {
        readSpans.push({
          startWord: vs.startWord,
          endWord: vs.endWord,
          startTime: vs.startTime,
          endTime: vs.endTime,
          verses: [vs],
        });
      }
      markCovered(vs.startWord - 2, vs.endWord + 2);
    }
    markCovered(cit.namedAtWordIndex, cit.endTokenIdx);

    // Effective verse range actually read if e.g. "Psalm 139:15-16" was cited early and v.16 gets its own clip on "next verse"
    const actualVersesRead = sortedVerses.map((v) => v.verse);
    const effectiveEndVerse =
      actualVersesRead.length > 0 && !misattribution && endVerse > Math.max(...actualVersesRead)
        ? Math.max(...actualVersesRead)
        : endVerse;

    const refVersesList = misattribution
      ? kjv.getVersesRange(
          misattribution.actualBook,
          misattribution.actualChapter,
          misattribution.actualVerseStart,
          misattribution.actualVerseEnd,
        )
      : kjv.getVersesRange(cit.book, cit.chapter, startVerse, effectiveEndVerse);

    const version = cit.version;
    const textSource: ScripturePayload['textSource'] =
      version && version !== 'KJV' ? 'spoken' : 'kjv';

    const warnings: Clip['warnings'] = [];
    if (misattribution) {
      warnings.push({
        code: 'misattribution',
        message: `Speaker said "${misattribution.spokenRef}", but quoted text matches ${misattribution.actualRef} (${Math.round(misattribution.confidence * 100)}% match).`,
      });
    }
    if (namedWithoutReading) {
      warnings.push({
        code: 'named-not-read',
        message: `Speaker named ${formatRef(cit.book, cit.chapter, startVerse, effectiveEndVerse)} but moved on without reading it, so it isn't shown.`,
      });
    }

    // One card per stretch of actual reading: when the speaker stops to talk for more than a few
    // seconds, the card goes away and comes back when the reading picks up again.
    const showings: ScriptureReadSpan[][] = [];
    for (const rs of readSpans) {
      const g = showings.at(-1);
      if (g && rs.startTime - g[g.length - 1].endTime <= SHOW_GAP_SEC) g.push(rs);
      else showings.push([rs]);
    }
    if (showings.length === 0) showings.push([]);

    showings.forEach((group, gIdx) => {
      const groupVerses = group.flatMap((rs) => rs.verses.map((v) => v.verse));
      const subset =
        !misattribution && groupVerses.length > 0 && showings.length > 1
          ? refVersesList.filter(
              (v) => v.verse >= Math.min(...groupVerses) && v.verse <= Math.max(...groupVerses),
            )
          : [];
      const versesList = subset.length > 0 ? subset : refVersesList;
      const vStart = subset.length > 0 ? subset[0].verse : startVerse;
      const vEnd = subset.length > 0 ? subset[subset.length - 1].verse : effectiveEndVerse;
      const kjvText = versesList.map((v) => v.text).join(' ');
      const spokenText = group
        .map((rs) =>
          words
            .slice(rs.startWord, rs.endWord + 1)
            .map((w) => w.text)
            .join(' '),
        )
        .join(' … ');
      const mismatchScore = spokenText ? computeMismatchScore(kjvText, spokenText) : 0;

      const nextShowStart = showings[gIdx + 1]?.[0]?.startTime ?? Number.POSITIVE_INFINITY;
      const clipStart = group.length > 0 ? group[0].startTime : words[cit.namedAtWordIndex].start;
      const clipEnd =
        group.length > 0
          ? Math.min(group[group.length - 1].endTime + 0.8, nextShowStart - 0.1)
          : words[Math.min(words.length - 1, cit.endTokenIdx)].end + 2.5;

      const reference = misattribution
        ? formatRef(cit.book, cit.chapter, startVerse, effectiveEndVerse)
        : formatRef(cit.book, cit.chapter, vStart, vEnd);
      const payload: ScripturePayload = {
        reference,
        book: cit.book,
        chapter: cit.chapter,
        verseStart: misattribution ? startVerse : vStart,
        verseEnd: misattribution ? effectiveEndVerse : vEnd,
        version,
        namedAtWordIndex: cit.namedAtWordIndex,
        namedAtTime: words[cit.namedAtWordIndex].start,
        readSpans: group,
        callbacks: [],
        kind: 'read',
        textSource,
        kjvText,
        spokenText,
        manualText: '',
        versesList,
        mismatchScore,
        wordSync: wordSyncDefault,
        misattribution,
        namedWithoutReading,
        blendMode: 'difference',
        trackingAmplitude: 10,
      };

      clips.push({
        id: crypto.randomUUID(),
        track: 'scripture',
        start: Number(clipStart.toFixed(3)),
        end: Number(clipEnd.toFixed(3)),
        // Named but never read: kept for review, but not shown in the video
        status: namedWithoutReading ? 'rejected' : warnings.length > 0 ? 'suggested' : 'accepted',
        confidence: misattribution ? 0.65 : namedWithoutReading ? 0.55 : 0.92,
        source: 'auto',
        warnings,
        evidence: words
          .slice(cit.namedAtWordIndex, Math.min(words.length, cit.endTokenIdx + 10))
          .map((w) => w.text)
          .join(' '),
        payload: { type: 'scripture', data: payload },
      });
    });
  }

  // Pass 3: Unreferenced Quotations via KJV 4-gram inverted index
  const STEP = 4;
  for (let i = 0; i < words.length - 8; i += STEP) {
    if (coveredWords[i]) continue;
    const tSec = words[i].start;
    if (range && (tSec < range.start || tSec > range.end)) continue;

    const sliceText = words
      .slice(i, Math.min(words.length, i + 22))
      .map((w) => w.text)
      .join(' ');
    const content = extractContentTokens(sliceText);
    if (content.length < 4) continue;

    const hitsCount = new Map<number, number>();
    for (let k = 0; k <= content.length - 4; k++) {
      const gram = `${content[k]}|${content[k + 1]}|${content[k + 2]}|${content[k + 3]}`;
      const entries = kjv.ngramMap.get(gram);
      if (!entries) continue;
      for (const eIdx of entries) {
        hitsCount.set(eIdx, (hitsCount.get(eIdx) ?? 0) + 1);
      }
    }

    if (hitsCount.size === 0) continue;
    const top = [...hitsCount.entries()].toSorted((a, b) =>
      b[1] !== a[1] ? b[1] - a[1] : a[0] - b[0],
    )[0];
    if (!top) continue;

    const entry = kjv.verses[top[0]];
    const match = findBestVerseReadSpan(
      words,
      i,
      Math.min(words.length - 1, i + 24),
      entry.text,
    );
    if (!match || match.score < 0.48) continue;

    let overlaps = false;
    for (let w = match.startWord; w <= match.endWord; w++) {
      if (coveredWords[w]) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    markCovered(match.startWord, match.endWord);
    const spokenText = words
      .slice(match.startWord, match.endWord + 1)
      .map((w) => w.text)
      .join(' ');

    const payload: ScripturePayload = {
      reference: formatRef(entry.book, entry.chapter, entry.verse, entry.verse),
      book: entry.book,
      chapter: entry.chapter,
      verseStart: entry.verse,
      verseEnd: entry.verse,
      version: null,
      namedAtWordIndex: null,
      namedAtTime: null,
      readSpans: [
        {
          startWord: match.startWord,
          endWord: match.endWord,
          startTime: words[match.startWord].start,
          endTime: words[match.endWord].end,
          verses: [
            {
              verse: entry.verse,
              startWord: match.startWord,
              endWord: match.endWord,
              startTime: words[match.startWord].start,
              endTime: words[match.endWord].end,
            },
          ],
        },
      ],
      callbacks: [],
      kind: 'quoted',
      textSource: 'kjv',
      kjvText: entry.text,
      spokenText,
      manualText: '',
      versesList: [{ verse: entry.verse, text: entry.text }],
      mismatchScore: computeMismatchScore(entry.text, spokenText),
      wordSync: wordSyncDefault,
      misattribution: null,
      namedWithoutReading: false,
      blendMode: 'difference',
      trackingAmplitude: 10,
    };

    clips.push({
      id: crypto.randomUUID(),
      track: 'scripture',
      start: words[match.startWord].start,
      end: Number((words[match.endWord].end + 0.8).toFixed(3)),
      status: 'suggested',
      confidence: Number(Math.min(0.92, match.score + 0.15).toFixed(2)),
      source: 'auto',
      warnings: [],
      evidence: spokenText,
      payload: { type: 'scripture', data: payload },
    });

    i = match.endWord;
  }

  void normalizeWordForScripture;
  return clips.toSorted((a, b) => a.start - b.start);
}
