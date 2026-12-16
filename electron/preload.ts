/**
 * Desktop bridge: lets the page hand big files to the app by their place on disk instead of
 * pushing every byte through page memory (which crashes the page on multi-GB sermon videos).
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron';

type BridgeResult = { ok: true; size: number } | { ok: false; error: string };

contextBridge.exposeInMainWorld('sermonDesktop', {
  /** Copy a picked/dropped file into the media store under `id`. */
  importMediaFile(file: File, id: string, name: string, mimeType: string): Promise<BridgeResult> {
    let filePath = '';
    try {
      filePath = webUtils.getPathForFile(file);
    } catch {
      filePath = '';
    }
    if (!filePath) return Promise.resolve({ ok: false, error: 'This file has no path on disk' });
    return ipcRenderer.invoke('media:import-file', { filePath, id, name, mimeType });
  },
  /** Extract a stored video's audio (48 kHz stereo WAV) into the media store under `dstId`. */
  extractAudio(srcId: string, dstId: string, name: string): Promise<BridgeResult> {
    return ipcRenderer.invoke('media:extract-audio', { srcId, dstId, name });
  },
});
