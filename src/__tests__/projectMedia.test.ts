import { describe, expect, it } from 'vitest';
import type { Project } from '../types/project';
import { collectProjectMediaRefs, mediaOnlyUsedBy } from '../lib/projectMedia';

const proj = (id: string, extra: Record<string, unknown>): Project =>
  ({ id, mediaLibrary: [], ...extra }) as unknown as Project;

describe('project media cleanup', () => {
  it('finds every stored file a project points at, however deep', () => {
    const p = proj('p1', {
      audio: { blobRef: 'audio-p1' },
      meta: { speakerMedia: { blobRef: 'speaker-p1' } },
      settings: { speakerPhotoBlobRef: 'speakerphoto-p1' },
      mediaLibrary: [
        { id: 'lib-a', blobRef: 'libblob-p1-lib-a', audioBlobRef: 'libaud-p1-lib-a' },
        { id: 'lib-b', blobRef: 'libblob-p1-lib-b' },
      ],
      clips: [
        {
          payload: {
            data: { mediaBlobRef: 'broll-c1-main', shots: [{ mediaBlobRef: 'broll-c1-s1' }] },
          },
        },
      ],
      emptyRef: { blobRef: '' },
      nullRef: { blobRef: null },
    });
    const { blobRefs, waveformIds } = collectProjectMediaRefs(p);
    expect([...blobRefs].sort()).toEqual(
      [
        'audio-p1',
        'broll-c1-main',
        'broll-c1-s1',
        'libaud-p1-lib-a',
        'libblob-p1-lib-a',
        'libblob-p1-lib-b',
        'speaker-p1',
        'speakerphoto-p1',
      ].sort(),
    );
    expect([...waveformIds].sort()).toEqual(['media-lib-a', 'media-lib-b']);
  });

  it('keeps files another project still uses', () => {
    const doomed = proj('p1', {
      audio: { blobRef: 'shared-audio' },
      mediaLibrary: [{ id: 'lib-a', blobRef: 'libblob-p1-lib-a' }],
    });
    const other = proj('p2', { audio: { blobRef: 'shared-audio' } });
    const { blobRefs, waveformIds } = mediaOnlyUsedBy(doomed, [other, doomed]);
    expect([...blobRefs]).toEqual(['libblob-p1-lib-a']);
    expect([...waveformIds]).toEqual(['media-lib-a']);
  });
});
