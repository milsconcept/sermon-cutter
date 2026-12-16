import { create } from 'zustand';
import {
  downloadCatalogBible,
  loadBibleCatalog,
  type BibleCatalogEntry,
} from '../analysis/bibleCatalog';
import { useProjectStore } from '../store/useProjectStore';

interface BibleCatalogState {
  entries: BibleCatalogEntry[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  /** Download progress (0–1) per catalog entry id. */
  downloads: Record<string, number>;
  load: (force?: boolean) => Promise<void>;
  /** Downloads, installs and applies a version to every clip that uses it. */
  install: (entry: BibleCatalogEntry) => Promise<{ ok: boolean; message: string }>;
}

export const useBibleCatalog = create<BibleCatalogState>((set, get) => ({
  entries: [],
  status: 'idle',
  error: null,
  downloads: {},

  load: async (force = false) => {
    if (!force && (get().status === 'loading' || get().status === 'ready')) return;
    set({ status: 'loading', error: null });
    try {
      const entries = await loadBibleCatalog({ force });
      set({ entries, status: 'ready' });
    } catch (err) {
      set({ status: 'error', error: (err as Error).message });
    }
  },

  install: async (entry) => {
    if (get().downloads[entry.id] !== undefined) {
      return { ok: false, message: `${entry.id} is already downloading.` };
    }
    const setProgress = (p: number) =>
      set((s) => ({ downloads: { ...s.downloads, [entry.id]: p } }));
    setProgress(0);
    try {
      const bible = await downloadCatalogBible(entry, setProgress);
      const store = useProjectStore.getState();
      await store.installBibleVersion(bible);
      const filled = await store.refillScriptureVersion(bible.id);
      const message =
        filled > 0
          ? `Installed ${bible.id} and filled ${filled} scripture clip${filled === 1 ? '' : 's'}.`
          : `Installed ${bible.id} (${bible.dataset.books.length} books).`;
      store.setStatusMessage(message);
      return { ok: true, message };
    } catch (err) {
      const message = `Couldn't install ${entry.id}: ${(err as Error).message}`;
      useProjectStore.getState().setStatusMessage(message);
      return { ok: false, message };
    } finally {
      set((s) => {
        const next = { ...s.downloads };
        delete next[entry.id];
        return { downloads: next };
      });
    }
  },
}));
