import { describe, expect, it, vi, afterEach } from 'vitest';

describe('Startup storage & IndexedDB recovery', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('initializes workspace cleanly instead of hanging if IndexedDB rejects', async () => {
    const fakeIndexedDb = {
      open: () => {
        throw new Error('IDB blocked or unavailable');
      },
    };
    vi.stubGlobal('indexedDB', fakeIndexedDb);

    const { useProjectStore } = await import('../../store/useProjectStore');
    await useProjectStore.getState().initStore();

    const state = useProjectStore.getState();
    expect(state.initialized).toBe(true);
    expect(state.project).toBeDefined();
    expect(state.project.id).toBeTruthy();

    // Even when IndexedDB rejects completely, saveMediaBlob -> loadMediaBlob resolves from session cache
    const { saveMediaBlob, loadMediaBlob, deleteMediaBlob } = await import('../storage');
    const saved = await saveMediaBlob(
      'test-mem-blob',
      new Blob(['hello-audio'], { type: 'audio/wav' }),
      'sermon.wav',
    );
    expect(saved).toBe('test-mem-blob');
    const loaded = await loadMediaBlob('test-mem-blob');
    expect(loaded?.name).toBe('sermon.wav');
    expect(loaded?.blob.size).toBe(11);
    await deleteMediaBlob('test-mem-blob');

    // Hydrates project videos & audio cleanly after switchProject even if one audio waveform fails
    const proj = {
      ...state.project,
      id: 'proj-refresh-test',
      mediaLibrary: [
        {
          id: 'vid-a',
          kind: 'video' as const,
          name: 'CamA.mp4',
          blobRef: 'blob-cam-a',
          mimeType: 'video/mp4',
          fileSize: 1024,
          durationSec: 60,
          addedAt: 1,
        },
        {
          id: 'vid-b',
          kind: 'video' as const,
          name: 'CamB.mp4',
          blobRef: 'blob-cam-b',
          audioBlobRef: 'aud-cam-b',
          mimeType: 'video/mp4',
          fileSize: 2048,
          durationSec: 60,
          addedAt: 2,
        },
      ],
    };
    await saveMediaBlob('blob-cam-a', new Blob(['video-a'], { type: 'video/mp4' }), 'CamA.mp4');
    await saveMediaBlob('blob-cam-b', new Blob(['video-b'], { type: 'video/mp4' }), 'CamB.mp4');
    const storageMod = await import('../storage');
    await storageMod.saveProject(proj);

    await useProjectStore.getState().switchProject('proj-refresh-test');
    const hydratedUrls = useProjectStore.getState().mediaObjectUrls;
    expect(hydratedUrls['blob-cam-a']).toBeTruthy();
    expect(hydratedUrls['blob-cam-b']).toBeTruthy();

    vi.unstubAllGlobals();
    // Cold-importing the whole store happens inside the test, so allow for a busy machine
  }, 30_000);
});
