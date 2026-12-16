import type { Project } from '../types/project';
import {
  formatSrtTimestamp,
  formatTimecode,
  sourceToEditedTime,
} from './timeMap';

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  return [
    headers.map(csvCell).join(','),
    ...rows.map((r) => r.map(csvCell).join(',')),
  ].join('\r\n');
}

export function exportProjectJson(project: Project): string {
  return JSON.stringify(project, null, 2);
}

export function exportScriptureCsv(project: Project): string {
  const rows = project.clips
    .filter((c) => c.track === 'scripture' && c.status !== 'rejected')
    .toSorted((a, b) => a.start - b.start)
    .map((c) => {
      if (c.payload.type !== 'scripture') return [];
      const d = c.payload.data;
      const txt =
        d.textSource === 'spoken'
          ? d.spokenText
          : d.textSource === 'manual'
            ? d.manualText
            : d.kjvText;
      return [formatTimecode(c.start), d.reference, txt];
    });
  return toCsv(['Timestamp', 'Reference', 'Text'], rows);
}

export function exportPunchlineCsv(project: Project): string {
  const rows = project.clips
    .filter((c) => c.track === 'punchline' && c.status !== 'rejected')
    .toSorted((a, b) => a.start - b.start)
    .map((c) => {
      if (c.payload.type !== 'punchline') return [];
      return [formatTimecode(c.start), c.payload.data.displayText];
    });
  return toCsv(['Timestamp', 'Quote'], rows);
}

export function exportCutListCsv(project: Project): string {
  const rows = project.cuts
    .toSorted((a, b) => a.start - b.start)
    .map((cut) => [
      formatTimecode(cut.start),
      formatTimecode(cut.end),
      cut.category,
      cut.risk,
      cut.suggestion,
      cut.applied ? 'yes' : 'no',
      cut.words,
    ]);
  return toCsv(
    ['Start', 'End', 'Category', 'Risk', 'Suggestion', 'Applied', 'Words'],
    rows,
  );
}

export function exportBrollShotListCsv(project: Project): string {
  const rows: Array<Array<unknown>> = [];
  const brollClips = project.clips
    .filter((c) => c.track === 'broll' && c.status !== 'rejected')
    .toSorted((a, b) => a.start - b.start);

  for (const clip of brollClips) {
    if (clip.payload.type !== 'broll') continue;
    const d = clip.payload.data;
    const has = d.mediaBlobRef ? 'yes' : 'no';
    rows.push([
      formatTimecode(clip.start),
      formatTimecode(clip.end),
      `${(clip.end - clip.start).toFixed(1)}s`,
      d.storyType,
      d.summary,
      d.storyline ?? '',
      has,
    ]);
    for (const [i, sh] of d.shots.entries()) {
      rows.push([
        formatTimecode(sh.start),
        formatTimecode(sh.end),
        `${(sh.end - sh.start).toFixed(1)}s`,
        `beat ${i + 1}`,
        sh.summary,
        '',
        sh.mediaBlobRef ? 'yes' : 'no',
      ]);
    }
  }

  return toCsv(
    ['start', 'end', 'duration', 'type', 'what the b-roll is about', 'storyline', 'has footage'],
    rows,
  );
}

/**
 * Generates an SRT file of the final edited audio (clipRange with applied cuts removed & timestamps retimed).
 */
export function exportRetimedSrt(project: Project): string {
  const retimedWords: Array<{ text: string; start: number; end: number }> = [];
  for (const w of project.words) {
    const eStart = sourceToEditedTime(w.start, project.cuts, project.clipRange);
    const eEnd = sourceToEditedTime(w.end, project.cuts, project.clipRange);
    if (eStart === null || eEnd === null) continue;
    retimedWords.push({
      text: w.text,
      start: eStart,
      end: Math.max(eStart + 0.05, eEnd),
    });
  }

  const cues: string[] = [];
  let idx = 0;
  let cueNum = 1;
  while (idx < retimedWords.length) {
    const slice = retimedWords.slice(idx, idx + 8);
    const start = slice[0].start;
    const end = slice[slice.length - 1].end;
    cues.push(
      `${cueNum}\r\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\r\n${slice
        .map((w) => w.text)
        .join(' ')}`,
    );
    cueNum++;
    idx += 8;
  }

  return cues.join('\r\n\r\n');
}

export function triggerFileDownload(
  content: string | Blob,
  filename: string,
  mimeType = 'text/plain;charset=utf-8',
): void {
  const blob =
    content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
