import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultProject } from '../lib/defaults';
import { projectAspectRatio, useProjectStore } from '../store/useProjectStore';

describe('Frame shape (aspect ratio) is remembered per project', () => {
  beforeEach(() => {
    const p = createDefaultProject('Shape');
    useProjectStore.setState((s) => ({ ...s, project: p, aspectRatio: '16:9', editorMode: 'sermon', past: [], future: [] }));
  });

  it('defaults to 16:9 for projects saved before the shape was remembered', () => {
    const p = createDefaultProject('Old');
    expect(projectAspectRatio(p)).toBe('16:9');
    expect(projectAspectRatio({ ...p, settings: { ...p.settings, aspectRatio: 'bogus' as never } })).toBe('16:9');
  });

  it('saves the chosen shape into the project so it comes back on reopen', () => {
    useProjectStore.getState().setAspectRatio('9:16');
    const { project, aspectRatio } = useProjectStore.getState();
    expect(aspectRatio).toBe('9:16');
    expect(project.settings.aspectRatio).toBe('9:16');
    expect(projectAspectRatio(project)).toBe('9:16');
  });

  it('undo of another edit does not change the saved shape', () => {
    const st = useProjectStore.getState();
    st.setClipRange(1, 20);
    st.setAspectRatio('1:1');
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().project.settings.aspectRatio).toBe('1:1');
  });

  it("a subproject tab's 9:16 view does not overwrite the project's shape, and leaving it restores it", () => {
    useProjectStore.getState().setAspectRatio('4:3');
    useProjectStore.getState().setEditorMode('reel');
    expect(useProjectStore.getState().aspectRatio).toBe('9:16');
    useProjectStore.getState().setAspectRatio('1:1');
    expect(useProjectStore.getState().project.settings.aspectRatio).toBe('4:3');
    useProjectStore.getState().switchToMainTimeline();
    expect(useProjectStore.getState().aspectRatio).toBe('4:3');
  });
});
