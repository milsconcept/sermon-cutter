/**
 * "Keep Person" masking runtime (browser only).
 *
 * Approach: MediaPipe PoseLandmarker with `outputSegmentationMasks` gives one segmentation mask
 * per detected person (instance segmentation), not just a single "all humans" matte. The box or
 * click the user makes picks the instance; a box-overlap tracker (`PersonTracker`) follows the same
 * instance through the clip. Each frame is analysed on a crop around the person's predicted box so
 * small people in wide church shots still get a usable resolution. If the pose model cannot find
 * the person on a frame, a whole-scene selfie segmenter limited to the person's box (minus other
 * detected people) is used instead.
 *
 * Mattes are stored in raw source-frame space keyed by source time, so moving, trimming or
 * re-scaling the clip on the timeline never invalidates them, and the same cache serves the live
 * preview and export.
 */
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type { ClipMaskConfig, PersonTrackSample } from '../types/project';
import type { ResolvedMediaAsset } from '../render/types';
import { syncVideoAssetToTime } from '../render/mediaCache';
import {
  computeAutoHumanMaskFromCanvas,
  getVisionRuntime,
  type VisionProgressCallback,
} from './aiVisionEngine';
import {
  getCachedAutoHumanMask,
  notifyMaskCacheReady,
  putCachedAutoHumanMask,
} from './maskCache';
import { getPersonBoxAt, personMatteCacheKey, setPersonMatteRegion } from './personMatteCache';
import {
  boxFromConfidence,
  composeBoxedPeopleMatte,
  composePersonMatte,
  computePersonCropRegion,
  confidenceMassInsideBox,
  cropBoxToFrame,
  frameBoxToCrop,
  PersonTracker,
  selectPersonAtPoint,
  selectPersonInstance,
  type CropRect,
  type NormBoxLike,
  type PersonInstance,
} from './personIsolation';

const POSE_MODEL_FULL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
const POSE_MODEL_LITE =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';

/** Longest side of the crop fed to the pose model. */
const ANALYSIS_MAX_DIM = 448;

let personSegmenterPromise: Promise<PoseLandmarker | null> | null = null;

async function getPersonSegmenter(onProgress?: VisionProgressCallback): Promise<PoseLandmarker | null> {
  if (!personSegmenterPromise) {
    personSegmenterPromise = (async () => {
      const { mp, fileset } = await getVisionRuntime(onProgress);
      onProgress?.({
        progress: 0.12,
        message: 'Loading person segmentation model…',
        activeModel: 'PoseLandmarker',
      });
      for (const model of [POSE_MODEL_FULL, POSE_MODEL_LITE]) {
        for (const delegate of ['GPU', 'CPU'] as const) {
          try {
            return await mp.PoseLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: model, delegate },
              runningMode: 'IMAGE',
              numPoses: 6,
              minPoseDetectionConfidence: 0.35,
              minPosePresenceConfidence: 0.35,
              outputSegmentationMasks: true,
            });
          } catch {
            // try the next delegate / model
          }
        }
      }
      personSegmenterPromise = null;
      return null;
    })();
  }
  return personSegmenterPromise;
}

interface CapturedCrop {
  canvas: HTMLCanvasElement;
  cw: number;
  ch: number;
  crop: CropRect;
}

/** Copies the crop region of the current frame synchronously (before any await). */
function captureCrop(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  crop: CropRect,
): CapturedCrop | null {
  if (typeof document === 'undefined' || !srcW || !srcH) return null;
  const pxW = Math.max(1, crop.w * srcW);
  const pxH = Math.max(1, crop.h * srcH);
  const s = Math.min(1, ANALYSIS_MAX_DIM / Math.max(pxW, pxH));
  const cw = Math.max(32, Math.round(pxW * s));
  const ch = Math.max(32, Math.round(pxH * s));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(source, crop.x * srcW, crop.y * srcH, pxW, pxH, 0, 0, cw, ch);
  } catch {
    return null;
  }
  return { canvas, cw, ch, crop };
}

function resampleNearest(
  src: Float32Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Float32Array {
  if (sw === dw && sh === dh) return src;
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
      out[y * dw + x] = src[sy * sw + sx];
    }
  }
  return out;
}

interface DetectedInstance {
  /** Box in source-frame coordinates. */
  box: NormBoxLike;
  /** Per-pixel person confidence at crop resolution (cw × ch). */
  conf: Float32Array;
}

async function detectInstancesInCrop(
  cap: CapturedCrop,
  onProgress?: VisionProgressCallback,
): Promise<DetectedInstance[]> {
  const seg = await getPersonSegmenter(onProgress);
  if (!seg) return [];
  const out: DetectedInstance[] = [];
  let res: ReturnType<PoseLandmarker['detect']> | null = null;
  try {
    res = seg.detect(cap.canvas);
    const masks = res.segmentationMasks ?? [];
    masks.forEach((m, i) => {
      const conf = resampleNearest(
        new Float32Array(m.getAsFloat32Array()),
        m.width,
        m.height,
        cap.cw,
        cap.ch,
      );
      let cropBox = boxFromConfidence(conf, cap.cw, cap.ch, 0.5);
      if (!cropBox) {
        // Fall back to the landmark extent when the mask is too faint.
        const lms = res?.landmarks?.[i] ?? [];
        const vis = lms.filter((p) => (p.visibility ?? 1) > 0.3);
        if (vis.length < 3) return;
        const xs = vis.map((p) => p.x);
        const ys = vis.map((p) => p.y);
        const minX = Math.max(0, Math.min(...xs));
        const maxX = Math.min(1, Math.max(...xs));
        const minY = Math.max(0, Math.min(...ys));
        const maxY = Math.min(1, Math.max(...ys));
        cropBox = {
          cx: (minX + maxX) / 2,
          cy: (minY + maxY) / 2,
          w: Math.max(0.02, (maxX - minX) * 1.2),
          h: Math.max(0.02, (maxY - minY) * 1.15),
        };
      }
      out.push({ box: cropBoxToFrame(cropBox, cap.crop), conf });
    });
  } catch {
    // per-frame model failure: treat as "nobody found"
  } finally {
    try {
      res?.close();
    } catch {
      // ignore
    }
  }
  return out;
}

async function readSelfieConfidence(cap: CapturedCrop): Promise<Float32Array | null> {
  const maskCanvas = await computeAutoHumanMaskFromCanvas(cap.canvas, 0.5);
  if (!maskCanvas) return null;
  const tmp = document.createElement('canvas');
  tmp.width = cap.cw;
  tmp.height = cap.ch;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(maskCanvas, 0, 0, cap.cw, cap.ch);
  const d = ctx.getImageData(0, 0, cap.cw, cap.ch).data;
  const out = new Float32Array(cap.cw * cap.ch);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3] / 255;
  return out;
}

function expandBox(b: NormBoxLike, sx: number, sy: number): NormBoxLike {
  return { cx: b.cx, cy: b.cy, w: b.w * sx, h: b.h * sy };
}

/**
 * Turns crop alpha into a matte canvas covering only the analysed crop; the crop's position in the
 * source frame is registered so the renderer can place it.
 */
function alphaToCropMatte(alpha: Uint8ClampedArray, cap: CapturedCrop): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = cap.cw;
  out.height = cap.ch;
  const ctx = out.getContext('2d')!;
  const img = ctx.createImageData(cap.cw, cap.ch);
  for (let i = 0; i < alpha.length; i++) {
    const j = i * 4;
    img.data[j] = 255;
    img.data[j + 1] = 255;
    img.data[j + 2] = 255;
    img.data[j + 3] = alpha[i];
  }
  ctx.putImageData(img, 0, 0);
  setPersonMatteRegion(out, cap.crop);
  return out;
}

export interface PersonMatteResult {
  /** White + alpha matte covering the whole source frame (source aspect ratio). */
  maskCanvas: HTMLCanvasElement;
  /** Box of the kept person in source coordinates (the input box when not matched). */
  box: NormBoxLike;
  /** Whether a pose instance was matched (false = boxed fallback matte). */
  matched: boolean;
  /** All people found on the analysed crop (source coordinates). */
  instances: NormBoxLike[];
}

/**
 * Computes a "keep only this person" matte for one frame.
 * `pick` chooses the instance index (default: best overlap with `targetBox`); return -1 for none.
 */
export async function computePersonMatteForFrame(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetBox: NormBoxLike,
  pick?: (instances: PersonInstance[]) => number,
  onProgress?: VisionProgressCallback,
): Promise<PersonMatteResult | null> {
  const crop = computePersonCropRegion(targetBox);
  const cap = captureCrop(source, srcW, srcH, crop);
  if (!cap) return null;
  const detected = await detectInstancesInCrop(cap, onProgress);
  const targetInCrop = frameBoxToCrop(targetBox, crop);
  const forPick: PersonInstance[] = detected.map((d) => ({
    box: d.box,
    inside: confidenceMassInsideBox(d.conf, cap.cw, cap.ch, targetInCrop),
  }));
  const idx = pick ? pick(forPick) : selectPersonInstance(forPick, targetBox);
  const confs = detected.map((d) => d.conf);

  let alpha: Uint8ClampedArray;
  let box: NormBoxLike = targetBox;
  if (idx >= 0 && idx < detected.length) {
    box = detected[idx].box;
    alpha = composePersonMatte(confs, idx, cap.cw, cap.ch, {
      gate: frameBoxToCrop(expandBox(box, 1.25, 1.15), crop),
    });
  } else {
    const selfie = await readSelfieConfidence(cap);
    const everyone = selfie ?? new Float32Array(cap.cw * cap.ch).fill(1);
    alpha = composeBoxedPeopleMatte(
      everyone,
      confs,
      cap.cw,
      cap.ch,
      frameBoxToCrop(expandBox(targetBox, 1.08, 1.04), crop),
    );
  }
  return {
    maskCanvas: alphaToCropMatte(alpha, cap),
    box,
    matched: idx >= 0,
    instances: detected.map((d) => d.box),
  };
}

/** Finds all people on the current frame (source coordinates), e.g. to show pickable boxes. */
export async function detectPeopleOnFrame(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  onProgress?: VisionProgressCallback,
): Promise<NormBoxLike[]> {
  const cap = captureCrop(source, srcW, srcH, { x: 0, y: 0, w: 1, h: 1 });
  if (!cap) return [];
  return (await detectInstancesInCrop(cap, onProgress)).map((d) => d.box);
}

let liveInflight = false;

/**
 * Live preview: computes the matte for the frame on screen in the background (one at a time) and
 * asks the preview to redraw when ready.
 */
export function ensurePersonMatteAsync(
  clipId: string,
  mask: ClipMaskConfig,
  asset: ResolvedMediaAsset,
  srcTime: number,
): void {
  if (liveInflight || typeof document === 'undefined') return;
  const key = personMatteCacheKey(clipId, srcTime);
  if (getCachedAutoHumanMask(key)) return;
  const box = getPersonBoxAt(mask, srcTime);
  if (!box) return;
  if (asset.kind === 'video') {
    const vid = asset.source as HTMLVideoElement;
    // Only analyse once the element actually shows this frame.
    if (vid.readyState < 2 || Math.abs(vid.currentTime - srcTime) > 0.12) return;
  }
  liveInflight = true;
  void computePersonMatteForFrame(asset.source, asset.width, asset.height, box)
    .then((res) => {
      if (res) {
        putCachedAutoHumanMask(key, res.maskCanvas);
        notifyMaskCacheReady();
      }
    })
    .finally(() => {
      liveInflight = false;
    });
}

/** Export: makes sure the matte for `srcTime` is cached before the frame is rendered. */
export async function preparePersonMatteAt(
  clipId: string,
  mask: ClipMaskConfig,
  asset: ResolvedMediaAsset,
  srcTime: number,
): Promise<void> {
  const key = personMatteCacheKey(clipId, srcTime);
  if (getCachedAutoHumanMask(key)) return;
  const box = getPersonBoxAt(mask, srcTime);
  if (!box) return;
  const res = await computePersonMatteForFrame(asset.source, asset.width, asset.height, box);
  if (res) putCachedAutoHumanMask(key, res.maskCanvas);
}

/**
 * Picks a person on the current frame from a box or click (source coordinates).
 * Returns null when a click hit nobody.
 */
export async function pickPersonOnFrame(
  asset: ResolvedMediaAsset,
  target: { box?: NormBoxLike; point?: { x: number; y: number } },
  onProgress?: VisionProgressCallback,
): Promise<PersonMatteResult | null> {
  let box = target.box ?? null;
  if (!box && target.point) {
    const people = await detectPeopleOnFrame(asset.source, asset.width, asset.height, onProgress);
    const idx = selectPersonAtPoint(
      people.map((b) => ({ box: b })),
      target.point.x,
      target.point.y,
    );
    if (idx < 0) return null;
    box = people[idx];
  }
  if (!box) return null;
  return computePersonMatteForFrame(asset.source, asset.width, asset.height, box, undefined, onProgress);
}

/**
 * Follows the chosen person across the whole clip (forward and backward from the anchor frame),
 * caching a matte for every analysed frame. Returns the tracked boxes.
 */
export async function bakePersonTrackForClip(opts: {
  clipId: string;
  asset: ResolvedMediaAsset;
  srcStart: number;
  srcEnd: number;
  anchorSrcTime: number;
  anchorBox: NormBoxLike;
  anchorMatte?: HTMLCanvasElement;
  sampleFps?: number;
  signal?: AbortSignal;
  onProgress?: VisionProgressCallback;
}): Promise<PersonTrackSample[]> {
  const { asset, clipId } = opts;
  const anchor: PersonTrackSample = { srcTime: opts.anchorSrcTime, ...opts.anchorBox };
  if (opts.anchorMatte) {
    putCachedAutoHumanMask(personMatteCacheKey(clipId, opts.anchorSrcTime), opts.anchorMatte);
  }
  if (asset.kind !== 'video') return [anchor];

  const video = asset.source as HTMLVideoElement;
  const fps = Math.max(4, Math.min(15, opts.sampleFps ?? 10));
  const step = 1 / fps;
  const lo = Math.min(opts.srcStart, opts.srcEnd);
  const hi = Math.max(opts.srcStart, opts.srcEnd);
  const forward: number[] = [];
  const backward: number[] = [];
  for (let t = opts.anchorSrcTime + step; t <= hi + 1e-3; t += step) forward.push(Math.min(hi, t));
  for (let t = opts.anchorSrcTime - step; t >= lo - 1e-3; t -= step) backward.push(Math.max(lo, t));
  const total = Math.max(1, forward.length + backward.length);
  let done = 0;
  const samples: PersonTrackSample[] = [anchor];

  for (const chain of [forward, backward]) {
    const tracker = new PersonTracker(opts.anchorBox);
    for (const t of chain) {
      if (opts.signal?.aborted) return samples.sort((a, b) => a.srcTime - b.srcTime);
      await syncVideoAssetToTime(video, t, true);
      const predicted = tracker.predict();
      let stepRes: { box: NormBoxLike; lost: boolean } = { box: predicted, lost: true };
      const res = await computePersonMatteForFrame(
        video,
        asset.width,
        asset.height,
        predicted,
        (insts) => {
          const r = tracker.step(insts);
          stepRes = r;
          return r.index;
        },
      );
      if (res) putCachedAutoHumanMask(personMatteCacheKey(clipId, t), res.maskCanvas);
      samples.push({
        srcTime: Number(t.toFixed(3)),
        cx: Number(stepRes.box.cx.toFixed(4)),
        cy: Number(stepRes.box.cy.toFixed(4)),
        w: Number(stepRes.box.w.toFixed(4)),
        h: Number(stepRes.box.h.toFixed(4)),
        ...(stepRes.lost ? { lost: true } : {}),
      });
      done++;
      if (done % 3 === 0 || done === total) {
        notifyMaskCacheReady();
        opts.onProgress?.({
          progress: Math.min(0.99, 0.05 + (done / total) * 0.94),
          message: `Following person (${done}/${total} frames)…`,
          activeModel: 'PoseLandmarker',
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }
  notifyMaskCacheReady();
  return samples.sort((a, b) => a.srcTime - b.srcTime);
}
