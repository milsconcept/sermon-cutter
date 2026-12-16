import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/storage', async () => {
  const actual = await vi.importActual<typeof import('../lib/storage')>('../lib/storage');
  return {
    ...actual,
    loadMediaBlob: vi.fn(async (ref: string) => ({
      id: ref,
      name: `${ref}.mp3`,
      mimeType: 'audio/mpeg',
      size: 1024,
      blob: new Blob(['mock-audio'], { type: 'audio/mpeg' }),
      createdAt: Date.now(),
    })),
    saveProject: vi.fn(async () => undefined),
    loadProject: vi.fn(async () => null),
    listProjects: vi.fn(async () => []),
  };
});

vi.mock('../lib/deepgram', () => ({
  transcribeAudioWithDeepgram: vi.fn(
    async () =>
      '1\n00:00:00,500 --> 00:00:01,200\nGrace\n\n2\n00:00:01,300 --> 00:00:02,100\nprevails.\n',
  ),
}));

import { ProjectInfoDialog } from '../components/ProjectInfoDialog';
import { createDefaultProject } from '../lib/defaults';
import { loadMediaBlob } from '../lib/storage';
import { getActivePreviewElements } from '../render/previewElements';
import { useProjectStore } from '../store/useProjectStore';
import type { Clip } from '../types/project';

describe('Per-media transcription, Project Info modal & strict 1-track-1-layer rules', () => {
  beforeAll(() => {
    if (typeof HTMLDialogElement !== 'undefined') {
      HTMLDialogElement.prototype.showModal ??= function showModal() {
        this.open = true;
      };
      HTMLDialogElement.prototype.close ??= function close() {
        this.open = false;
      };
    }
  });

  beforeEach(() => {
    cleanup();
    const p = createDefaultProject('Fresh Sermon');
    useProjectStore.setState((s) => ({
      ...s,
      project: p,
      past: [],
      future: [],
      apiKeys: { ...s.apiKeys, deepgramKey: 'dg-test-key' },
      playheadSec: 0,
    }));
  });

  it('transcribes individual video & audio items and auto-spawns linked captions when dragged onto the timeline', async () => {
    const base = createDefaultProject('Per Media Transcript');
    base.mediaLibrary = [
      {
        id: 'lib-v1',
        kind: 'video',
        name: 'PreacherClip.mp4',
        blobRef: 'blob-v1',
        audioBlobRef: 'blob-v1-aud',
        mimeType: 'video/mp4',
        fileSize: 2048,
        durationSec: 8,
        addedAt: 1,
      },
      {
        id: 'lib-a1',
        kind: 'audio',
        name: 'VoiceNote.mp3',
        blobRef: 'blob-a1',
        mimeType: 'audio/mpeg',
        fileSize: 1024,
        durationSec: 6,
        addedAt: 2,
      },
    ];
    useProjectStore.setState((s) => ({ ...s, project: base }));

    // 1. Transcribe individual video item inside Media Library
    const vidWordCount = await useProjectStore.getState().transcribeMediaLibraryItem('lib-v1');
    expect(vidWordCount).toBe(2);

    const afterVidTr = useProjectStore.getState().project;
    const updatedVidLib = afterVidTr.mediaLibrary?.find((m) => m.id === 'lib-v1');
    expect(updatedVidLib?.transcript?.wordCount).toBe(2);
    expect(updatedVidLib?.transcript?.words.map((w) => w.text)).toEqual(['Grace', 'prevails.']);
    expect(afterVidTr.transcripts?.some((t) => t.linkedMediaId === 'lib-v1')).toBe(true);

    // 2. Drag/place transcribed video onto v1 at 12s -> auto-spawns linked captions above v1
    useProjectStore.getState().placeMediaOnTimeline('lib-v1', { timelineStart: 12, trackId: 'v1' });
    const afterPlaceVid = useProjectStore.getState().project;
    const placedVid = afterPlaceVid.mediaClips?.find((m) => m.mediaId === 'lib-v1');
    expect(placedVid).toBeDefined();
    expect(placedVid?.trackId).toBe('v1');
    expect(placedVid?.timelineStart).toBe(12);

    const vidCaptions = afterPlaceVid.clips.filter((c) => c.linkedMediaClipId === placedVid?.id);
    expect(vidCaptions.length).toBeGreaterThanOrEqual(1);
    expect(vidCaptions[0].track).toBe('caption');
    expect(vidCaptions[0].trackId).not.toBe('v1');
    expect(vidCaptions[0].start).toBeCloseTo(12.5, 2);

    // Dragging placed video clip +8s shifts its auto-captions seamlessly
    useProjectStore.getState().commitMediaClipPosition(placedVid!.id, 20, 'v1');
    const afterMoveVid = useProjectStore.getState().project.clips.filter(
      (c) => c.linkedMediaClipId === placedVid?.id,
    );
    expect(afterMoveVid[0].start).toBeCloseTo(20.5, 2);

    // 3. Transcribe individual audio item & place onto a1 -> auto-spawns linked captions on visual track
    const audWordCount = await useProjectStore.getState().transcribeMediaLibraryItem('lib-a1');
    expect(audWordCount).toBe(2);
    useProjectStore.getState().placeMediaOnTimeline('lib-a1', { timelineStart: 35, trackId: 'a1' });
    const afterPlaceAud = useProjectStore.getState().project;
    const placedAud = afterPlaceAud.mediaClips?.find((m) => m.mediaId === 'lib-a1');
    expect(placedAud?.trackId).toBe('a1');
    const audCaptions = afterPlaceAud.clips.filter((c) => c.linkedMediaClipId === placedAud?.id);
    expect(audCaptions.length).toBeGreaterThanOrEqual(1);
    expect(audCaptions[0].trackId).not.toBe('a1');
    expect(audCaptions[0].trackId).not.toBe('v1');
    expect(audCaptions[0].start).toBeCloseTo(35.5, 2);
  });

  it('enforces 1 track = 1 layer across overlapping overlays/media drags and composites bottom-to-top by track', () => {
    const p = createDefaultProject('Single Layer Rules');
    p.mediaClips = [
      {
        id: 'mc-v1',
        trackId: 'v1',
        kind: 'video',
        mediaId: 'm-v1',
        name: 'Base.mp4',
        timelineStart: 0,
        sourceStart: 0,
        sourceEnd: 6,
        mediaDurationSec: 6,
      },
    ];
    useProjectStore.setState((s) => ({ ...s, project: p }));

    const titleClip: Clip = {
      id: 'clip-title',
      track: 'punchline',
      trackId: 'v2',
      start: 0,
      end: 4,
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
      payload: {
        type: 'punchline',
        data: {
          displayText: 'Sermon Point',
          score: 0.9,
          star: false,
          variant: 'large-centered',
          placement: 'lower-third',
          startWord: 0,
          endWord: 1,
          blendMode: 'source-over',
          trackingAmplitude: 1,
        },
      },
    };
    const brollClip: Clip = {
      id: 'clip-broll',
      track: 'punchline',
      trackId: 'v2',
      start: 1,
      end: 5,
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
      payload: {
        type: 'punchline',
        data: {
          displayText: 'Second Overlay',
          score: 0.88,
          star: false,
          variant: 'left-accent-bar',
          placement: 'fullscreen',
          startWord: 0,
          endWord: 1,
          blendMode: 'source-over',
          trackingAmplitude: 1,
        },
      },
    };

    const store = useProjectStore.getState();
    store.addClip(titleClip);
    store.addClip(brollClip);

    const afterAdds = useProjectStore.getState().project;
    const savedTitle = afterAdds.clips.find((c) => c.id === 'clip-title')!;
    const savedBroll = afterAdds.clips.find((c) => c.id === 'clip-broll')!;
    expect(savedTitle.trackId).toBe('v2');
    // Overlapping overlay must NEVER share v2 — allocated onto a dedicated track layer
    expect(savedBroll.trackId).not.toBe('v2');
    expect(savedBroll.trackId).not.toBe('v1');

    // Moving broll onto occupied v1 (0..6s) separates onto its own track rather than merging layers inside v1
    useProjectStore.getState().commitOverlayClipPosition('clip-broll', 1, 'v1');
    const afterCollisionMove = useProjectStore
      .getState()
      .project.clips.find((c) => c.id === 'clip-broll')!;
    expect(afterCollisionMove.trackId).not.toBe('v1');

    // Moving titleClip to an empty gap at 10s on v1 succeeds on v1 cleanly (1 layer)
    useProjectStore.getState().commitOverlayClipPosition('clip-title', 10, 'v1');
    const afterFreeMove = useProjectStore
      .getState()
      .project.clips.find((c) => c.id === 'clip-title')!;
    expect(afterFreeMove.trackId).toBe('v1');
    expect(afterFreeMove.start).toBeCloseTo(10, 2);

    // Compositing / preview hit-test order strictly puts higher tracks (v2) in front of lower tracks (v1)
    const layered = createDefaultProject('Track Z Order');
    layered.mediaClips = [
      {
        id: 'img-top-v2',
        trackId: 'v2',
        kind: 'image',
        mediaId: 'm-img',
        name: 'TopImage.png',
        timelineStart: 0,
        sourceStart: 0,
        sourceEnd: 5,
        mediaDurationSec: 5,
      },
    ];
    layered.clips = [
      {
        ...titleClip,
        id: 'title-bottom-v1',
        trackId: 'v1',
        start: 0,
        end: 5,
      },
    ];
    const elements = getActivePreviewElements(2, layered, 1920, 1080);
    expect(elements.map((e) => e.id)).toEqual(['title-bottom-v1', 'img-top-v2']);
  });

  it('edits project metadata, brand, speaker, and selects backdrop via ProjectInfoDialog', () => {
    const p = createDefaultProject('Initial Sermon');
    p.mediaLibrary = [
      {
        id: 'bg-img-1',
        kind: 'image',
        name: 'stage-backdrop.png',
        blobRef: 'blob-bg-stage',
        mimeType: 'image/png',
        fileSize: 4096,
        durationSec: 10,
        addedAt: 10,
      },
    ];
    useProjectStore.setState((s) => ({
      ...s,
      project: p,
      projectsList: [{ id: p.id, name: p.name, updatedAt: p.updatedAt }],
    }));

    render(createElement(ProjectInfoDialog, { open: true, onClose: vi.fn() }));

    fireEvent.change(screen.getByPlaceholderText('Untitled Sermon'), {
      target: { value: 'Sunday Morning Edit' },
    });
    fireEvent.change(screen.getByPlaceholderText('Church or Ministry Name'), {
      target: { value: 'Champions Turf' },
    });
    fireEvent.change(screen.getByPlaceholderText('Message Title'), {
      target: { value: 'Built to Remain' },
    });
    fireEvent.change(screen.getByPlaceholderText('Speaker Name'), {
      target: { value: 'Pastor Afolarin' },
    });
    fireEvent.click(screen.getByRole('button', { name: /stage-backdrop\.png/i }));

    const stateAfter = useProjectStore.getState();
    const updated = stateAfter.project;
    expect(updated.name).toBe('Sunday Morning Edit');
    expect(stateAfter.projectsList.find((x) => x.id === updated.id)?.name).toBe(
      'Sunday Morning Edit',
    );
    expect(updated.meta.brand.churchName).toBe('Champions Turf');
    expect(updated.meta.title).toBe('Built to Remain');
    expect(updated.meta.speakerName).toBe('Pastor Afolarin');
    expect(updated.meta.speakerMedia).toEqual({
      blobRef: 'blob-bg-stage',
      mediaType: 'image',
      name: 'stage-backdrop.png',
    });
  });

  it('recovers transcription cleanly from live mediaObjectUrls when IndexedDB & disk lookup return undefined', async () => {
    const p = createDefaultProject('FallbackTest');
    p.mediaLibrary = [
      {
        id: 'lib-fb-1',
        kind: 'audio',
        name: 'The Cardinal Promises.mp3',
        blobRef: 'blob-fb-raw',
        audioBlobRef: 'aud-fb-wav',
        mimeType: 'audio/mpeg',
        fileSize: 2048,
        durationSec: 120,
        addedAt: 1,
      },
    ];
    useProjectStore.setState((s) => ({
      ...s,
      project: p,
      apiKeys: { geminiKey: '', claudeKey: '', deepgramKey: 'dg-test-key' },
      mediaObjectUrls: {
        'aud-fb-wav': 'blob:http://localhost:5175/in-memory-wav',
      },
    }));

    vi.mocked(loadMediaBlob)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    const fetchSpy = vi.fn(async () =>
      new Response(new Blob(['RIFF-mock-wav'], { type: 'audio/wav' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    try {
      const count = await useProjectStore
        .getState()
        .transcribeMediaLibraryItem('lib-fb-1');
      expect(count).toBe(2);
      expect(fetchSpy).toHaveBeenCalledWith('blob:http://localhost:5175/in-memory-wav');
      const updated = useProjectStore
        .getState()
        .project.mediaLibrary?.find((m) => m.id === 'lib-fb-1');
      expect(updated?.transcript?.wordCount).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
