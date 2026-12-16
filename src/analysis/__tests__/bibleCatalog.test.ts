import { describe, expect, it } from 'vitest';
import {
  buildCatalogFromTree,
  catalogEntryFromFile,
  findCatalogEntry,
  isVersionInstalled,
} from '../bibleCatalog';
import { parseBibleXml, resolveScriptureVerses } from '../bibleLibrary';
import type { InstalledBibleVersion } from '../../types/project';

describe('bible catalog', () => {
  it('maps Beblia English file names to the codes preachers use', () => {
    expect(catalogEntryFromFile('EnglishNKJBible.xml', 5_000_000)).toMatchObject({
      id: 'NKJV',
      language: 'English',
      aliases: ['NKJ'],
      url: 'https://raw.githubusercontent.com/Beblia/Holy-Bible-XML-Format/master/EnglishNKJBible.xml',
    });
    expect(catalogEntryFromFile('EnglishAmplifiedBible.xml', 1)?.id).toBe('AMP');
    expect(catalogEntryFromFile('EnglishKJBible.xml', 1)?.bundled).toBe(true);
    expect(catalogEntryFromFile('EnglishASVBible.xml', 1)?.publicDomain).toBe(true);
  });

  it('names other languages LANGUAGE-CODE', () => {
    expect(catalogEntryFromFile('Yoruba2010Bible.xml', 1)?.id).toBe('YORUBA-2010');
    expect(catalogEntryFromFile('YorubaBible.xml', 1)?.id).toBe('YORUBA');
    expect(catalogEntryFromFile('SpanishRVR1960Bible.xml', 1)).toMatchObject({
      id: 'SPANISH-RVR1960',
      language: 'Spanish',
    });
    expect(catalogEntryFromFile('README.md', 1)).toBeNull();
  });

  it('builds a sorted catalog with English first and skips non-Bible files', () => {
    const cat = buildCatalogFromTree([
      { path: 'Yoruba2010Bible.xml', size: 3, type: 'blob' },
      { path: 'EnglishNIVBible.xml', size: 2, type: 'blob' },
      { path: 'tools', type: 'tree' },
      { path: 'tools/x/README.md', size: 1, type: 'blob' },
      { path: 'AfrikaansBible.xml', size: 1, type: 'blob' },
    ]);
    expect(cat.map((e) => e.id)).toEqual(['NIV', 'AFRIKAANS', 'YORUBA-2010']);
  });

  it('finds entries by id or alias, ignoring case and punctuation', () => {
    const cat = buildCatalogFromTree([
      { path: 'EnglishNKJBible.xml', size: 1, type: 'blob' },
      { path: 'EnglishNASUBible.xml', size: 1, type: 'blob' },
    ]);
    expect(findCatalogEntry(cat, 'nkjv')?.id).toBe('NKJV');
    expect(findCatalogEntry(cat, 'NKJ')?.id).toBe('NKJV');
    expect(findCatalogEntry(cat, 'NASB 1995')?.id).toBe('NASB1995');
    expect(findCatalogEntry(cat, 'XYZ')).toBeNull();
  });

  it('reports installed / missing versions', () => {
    const cat = buildCatalogFromTree([{ path: 'EnglishNKJBible.xml', size: 1, type: 'blob' }]);
    const installed = [{ id: 'NKJV' }] as InstalledBibleVersion[];
    expect(isVersionInstalled(installed, 'KJV', cat)).toBe(true);
    expect(isVersionInstalled(installed, null, cat)).toBe(true);
    expect(isVersionInstalled(installed, 'NKJ', cat)).toBe(true);
    expect(isVersionInstalled(installed, 'NIV', cat)).toBe(false);
  });

  it('resolves verses from a downloaded Beblia version', () => {
    const xml = `<?xml version="1.0"?><bible translation="English NKJ 1982" status="Copyright"><testament name="New">
      <book number="43"><chapter number="3"><verse number="16">For God so loved the world…</verse></chapter></book>
    </testament></bible>`;
    const bible: InstalledBibleVersion = {
      id: 'NKJV',
      name: 'New King James Version',
      format: 'xml',
      installedAt: 1,
      dataset: parseBibleXml(xml),
    };
    const r = resolveScriptureVerses({
      kjv: null,
      installedBibles: [bible],
      preferredVersion: 'nkjv',
      book: 'John',
      chapter: 3,
      verseStart: 16,
      verseEnd: 16,
    });
    expect(r.resolvedVersion).toBe('NKJV');
    expect(r.verses[0].text).toContain('For God so loved');
  });
});
