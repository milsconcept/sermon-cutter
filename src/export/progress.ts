/** What an export is doing right now, for the progress display. */
export type ExportStage = 'preparing' | 'audio' | 'frames' | 'finishing';

export interface ExportProgressInfo {
  /** Omitted by exporters that only report frames */
  stage?: ExportStage;
  /** 0–1 within the current stage */
  progress: number;
  frame: number;
  totalFrames: number;
  etaSec?: number;
}
