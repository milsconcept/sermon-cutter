import type { Clip, Project } from '../types/project';

/**
 * Project details (sermon title, church name, speaker name) are the master copy for every title
 * card and Now Ministering card. Returns the clips with those fields brought in line, or the same
 * array when nothing needed changing (so callers can skip a no-op undo step).
 *
 * A title card's subtitle is replaced too when it was just repeating the church name (or empty);
 * a custom subtitle is kept. Empty project fields never wipe a card's text.
 */
export function syncCardsWithProjectDetails(project: Project, previousChurchName?: string): Clip[] {
  const title = project.meta.title?.trim() ?? '';
  const speaker = project.meta.speakerName?.trim() ?? '';
  const church = project.meta.brand?.churchName?.trim() ?? '';
  let changed = false;

  const clips = project.clips.map((c) => {
    if (c.payload.type === 'title') {
      const d = c.payload.data;
      const next = { ...d };
      if (title && d.title !== project.meta.title) next.title = project.meta.title;
      if (church && d.churchName !== project.meta.brand.churchName) {
        const subtitleWasChurch =
          !d.subtitle?.trim() ||
          d.subtitle === d.churchName ||
          (previousChurchName !== undefined && d.subtitle === previousChurchName);
        next.churchName = project.meta.brand.churchName;
        if (subtitleWasChurch) next.subtitle = project.meta.brand.churchName;
      }
      if (next.title === d.title && next.churchName === d.churchName && next.subtitle === d.subtitle) return c;
      changed = true;
      return { ...c, payload: { type: 'title' as const, data: next } };
    }
    if (c.payload.type === 'nowMinistering') {
      const d = c.payload.data;
      if (!speaker || d.speakerName === project.meta.speakerName) return c;
      changed = true;
      return {
        ...c,
        payload: { type: 'nowMinistering' as const, data: { ...d, speakerName: project.meta.speakerName } },
      };
    }
    return c;
  });

  return changed ? clips : project.clips;
}
