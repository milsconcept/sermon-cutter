import type {
  FaceDetector,
  ImageSegmenter,
  InteractiveSegmenter,
  NormalizedLandmark,
  ObjectDetector,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';
import type {
  AspectRatio,
  ClipMaskPromptPoint,
  MotionTrackerEngine,
  MotionTrackSample,
  MotionTrackSourceType,
  PlanarQuadPoint,
} from '../types/project';
import { integrateSpeedRamp } from '../lib/keyframes';
import { syncVideoAssetToTime } from '../render/mediaCache';
import type { ResolvedMediaAsset } from '../render/types';
import {
  computeMaskCentroidAndBox,
  computePlanarTransformFromCorners,
  computeTrackPatchMatch,
  detectFrameCutScore,
  extractLumaPatch,
  rgbaToGrayDownsampled,
  trackPlanarQuadFrame,
  type NormBox,
} from './trackingMath';
import {
  buildAutoHumanMaskKey,
  getAutoHumanInflight,
  getCachedAutoHumanMask,
  notifyMaskCacheReady,
  putCachedAutoHumanMask,
  quantizeMaskTimeMs,
  setAutoHumanInflight,
} from './maskCache';

export interface DetectedSubjectCandidate {
  box: NormBox;
  label: string;
  score: number;
  kind: 'human' | 'object';
}

export interface VisionProgressCallback {
  (info: { progress: number; message: string; activeModel?: string }): void;
}

const LOCAL_WASM_DIR = '/mediapipe/wasm';
const CDN_WASM_DIR = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';

const MODEL_URLS = {
  faceDetector:
    'https://storage.googleapis.com/mediapipe-models/face_detector/blazeface_short_range/float16/latest/blazeface_short_range.tflite',
  poseLandmarker:
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  objectDetector:
    'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite',
  selfieSegmenter:
    'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  interactiveSegmenter:
    'https://storage.googleapis.com/mediapipe-models/interactive_segmenter_v2/magic_touch/int8/latest/interactive_segmentation.task',
};

const SAM_MODEL_ID = 'Xenova/slimsam-77-uniform';

type MpModule = typeof import('@mediapipe/tasks-vision');

let mpModulePromise: Promise<MpModule> | null = null;
let wasmFilesetPromise: Promise<Awaited<ReturnType<MpModule['FilesetResolver']['forVisionTasks']>>> | null =
  null;
let faceDetectorPromise: Promise<FaceDetector | null> | null = null;
let poseLandmarkerPromise: Promise<PoseLandmarker | null> | null = null;
let objectDetectorPromise: Promise<ObjectDetector | null> | null = null;
let imageSegmenterPromise: Promise<ImageSegmenter | null> | null = null;
let interactiveSegmenterPromise: Promise<InteractiveSegmenter | null> | null = null;

interface SamBundle {
  model: unknown;
  processor: unknown;
  RawImage: typeof import('@huggingface/transformers').RawImage;
}
let samBundlePromise: Promise<SamBundle | null> | null = null;
const samEmbeddingCache = new Map<
  string,
  {
    image_embeddings: unknown;
    image_positional_embeddings: unknown;
    original_sizes: unknown;
    reshaped_input_sizes: unknown;
  }
>();

async function loadMpModule(): Promise<MpModule> {
  if (!mpModulePromise) {
    mpModulePromise = import('@mediapipe/tasks-vision');
  }
  return mpModulePromise;
}

async function getWasmFileset(onProgress?: VisionProgressCallback) {
  if (!wasmFilesetPromise) {
    wasmFilesetPromise = (async () => {
      const mp = await loadMpModule();
      onProgress?.({
        progress: 0.05,
        message: 'Initializing MediaPipe Vision runtime…',
        activeModel: 'wasm',
      });
      try {
        return await mp.FilesetResolver.forVisionTasks(LOCAL_WASM_DIR);
      } catch {
        return await mp.FilesetResolver.forVisionTasks(CDN_WASM_DIR);
      }
    })();
  }
  return wasmFilesetPromise;
}

/** Shared MediaPipe module + WASM fileset (loaded once) for other vision modules. */
export async function getVisionRuntime(onProgress?: VisionProgressCallback) {
  const mp = await loadMpModule();
  const fileset = await getWasmFileset(onProgress);
  return { mp, fileset };
}

async function withGpuCpuFallback<T>(
  factory: (delegate: 'GPU' | 'CPU') => Promise<T>,
): Promise<T | null> {
  try {
    return await factory('GPU');
  } catch {
    try {
      return await factory('CPU');
    } catch {
      return null;
    }
  }
}

async function getFaceDetector(onProgress?: VisionProgressCallback) {
  if (!faceDetectorPromise) {
    faceDetectorPromise = (async () => {
      const mp = await loadMpModule();
      const fileset = await getWasmFileset(onProgress);
      onProgress?.({
        progress: 0.1,
        message: 'Loading BlazeFace detector (~0.25 MB)…',
        activeModel: 'BlazeFace',
      });
      return withGpuCpuFallback((delegate) =>
        mp.FaceDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URLS.faceDetector, delegate },
          runningMode: 'IMAGE',
          minDetectionConfidence: 0.45,
        }),
      );
    })();
  }
  return faceDetectorPromise;
}

async function getPoseLandmarker(onProgress?: VisionProgressCallback) {
  if (!poseLandmarkerPromise) {
    poseLandmarkerPromise = (async () => {
      const mp = await loadMpModule();
      const fileset = await getWasmFileset(onProgress);
      onProgress?.({
        progress: 0.15,
        message: 'Loading PoseLandmarker Lite (~5.8 MB)…',
        activeModel: 'PoseLandmarker',
      });
      return withGpuCpuFallback((delegate) =>
        mp.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URLS.poseLandmarker, delegate },
          runningMode: 'IMAGE',
          numPoses: 4,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
        }),
      );
    })();
  }
  return poseLandmarkerPromise;
}

async function getObjectDetector(onProgress?: VisionProgressCallback) {
  if (!objectDetectorPromise) {
    objectDetectorPromise = (async () => {
      const mp = await loadMpModule();
      const fileset = await getWasmFileset(onProgress);
      onProgress?.({
        progress: 0.15,
        message: 'Loading EfficientDet-Lite0 object tracker (~4.4 MB)…',
        activeModel: 'EfficientDet',
      });
      return withGpuCpuFallback((delegate) =>
        mp.ObjectDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URLS.objectDetector, delegate },
          runningMode: 'IMAGE',
          maxResults: 10,
          scoreThreshold: 0.3,
        }),
      );
    })();
  }
  return objectDetectorPromise;
}

async function getImageSegmenter(onProgress?: VisionProgressCallback) {
  if (!imageSegmenterPromise) {
    imageSegmenterPromise = (async () => {
      try {
        const mp = await loadMpModule();
        const fileset = await getWasmFileset(onProgress);
        onProgress?.({
          progress: 0.15,
          message: 'Loading Auto-Human Selfie Segmenter (~0.25 MB)…',
          activeModel: 'SelfieSegmenter',
        });
        const seg = await withGpuCpuFallback((delegate) =>
          mp.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_URLS.selfieSegmenter, delegate },
            runningMode: 'IMAGE',
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          }),
        );
        if (!seg) imageSegmenterPromise = null;
        return seg;
      } catch {
        imageSegmenterPromise = null;
        return null;
      }
    })();
  }
  return imageSegmenterPromise;
}

async function getInteractiveSegmenter(onProgress?: VisionProgressCallback) {
  if (!interactiveSegmenterPromise) {
    interactiveSegmenterPromise = (async () => {
      try {
        const mp = await loadMpModule();
        const fileset = await getWasmFileset(onProgress);
        onProgress?.({
          progress: 0.18,
          message: 'Loading MagicTouch interactive brush segmenter…',
          activeModel: 'MagicTouch',
        });
        return await mp.InteractiveSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URLS.interactiveSegmenter, delegate: 'CPU' },
        });
      } catch {
        interactiveSegmenterPromise = null;
        return null;
      }
    })();
  }
  return interactiveSegmenterPromise;
}

async function getSamBundle(onProgress?: VisionProgressCallback): Promise<SamBundle | null> {
  if (!samBundlePromise) {
    samBundlePromise = (async () => {
      try {
        onProgress?.({
          progress: 0.1,
          message: 'Loading SlimSAM WebGPU/WASM model (first download takes ~15–40 MB cached)…',
          activeModel: 'SlimSAM',
        });
        const tf = await import('@huggingface/transformers');
        tf.env.allowLocalModels = false;
        const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
        const [model, processor] = await Promise.all([
          tf.SamModel.from_pretrained(SAM_MODEL_ID, {
            device: hasWebGpu ? 'webgpu' : 'wasm',
            dtype: hasWebGpu ? 'fp16' : 'q8',
          }),
          tf.AutoProcessor.from_pretrained(SAM_MODEL_ID),
        ]);
        return { model, processor, RawImage: tf.RawImage };
      } catch {
        samBundlePromise = null;
        return null;
      }
    })();
  }
  return samBundlePromise;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function boxIoU(a: NormBox, b: NormBox): number {
  const ax1 = a.cx - a.w * 0.5;
  const ax2 = a.cx + a.w * 0.5;
  const ay1 = a.cy - a.h * 0.5;
  const ay2 = a.cy + a.h * 0.5;
  const bx1 = b.cx - b.w * 0.5;
  const bx2 = b.cx + b.w * 0.5;
  const by1 = b.cy - b.h * 0.5;
  const by2 = b.cy + b.h * 0.5;
  const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
  const iy = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
  const inter = ix * iy;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function drawFrameToWorkCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxDim = 512,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; w: number; h: number } {
  const aspect = Math.max(0.1, srcW) / Math.max(0.1, srcH);
  const w = srcW >= srcH ? Math.min(maxDim, srcW) : Math.max(64, Math.round(Math.min(maxDim, srcH) * aspect));
  const h = srcW >= srcH ? Math.max(64, Math.round(w / aspect)) : Math.min(maxDim, srcH);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0, w, h);
  return { canvas, ctx, w, h };
}

function extractHumanBoxesFromCanvas(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  faceDet: FaceDetector | null,
  poseDet: PoseLandmarker | null,
): DetectedSubjectCandidate[] {
  const out: DetectedSubjectCandidate[] = [];

  if (poseDet) {
    try {
      const res = poseDet.detect(canvas);
      for (const lms of res.landmarks ?? []) {
        // Upper body + face landmarks (nose 0, shoulders 11/12, hips 23/24)
        const keyPts = [lms[0], lms[11], lms[12], lms[23], lms[24]].filter(Boolean);
        const allVis = lms.filter((p: NormalizedLandmark) => (p.visibility ?? 0.5) > 0.3);
        const pts = keyPts.length >= 2 ? keyPts : allVis;
        if (pts.length === 0) continue;
        let minX = 1;
        let maxX = 0;
        let minY = 1;
        let maxY = 0;
        for (const p of pts) {
          minX = Math.min(minX, clamp(p.x, 0, 1));
          maxX = Math.max(maxX, clamp(p.x, 0, 1));
          minY = Math.min(minY, clamp(p.y, 0, 1));
          maxY = Math.max(maxY, clamp(p.y, 0, 1));
        }
        const bw = clamp(Math.max(0.12, (maxX - minX) * 1.45), 0.1, 0.9);
        const bh = clamp(Math.max(0.2, (maxY - minY) * 1.35), 0.15, 0.94);
        // Weight horizontal center strongly around nose + mid-shoulder so arms reaching out don't jerk frame
        const nose = lms[0];
        const lSh = lms[11];
        const rSh = lms[12];
        const midShoulderX = lSh && rSh ? (lSh.x + rSh.x) * 0.5 : (minX + maxX) * 0.5;
        const cx = clamp(nose ? nose.x * 0.45 + midShoulderX * 0.55 : midShoulderX, 0.03, 0.97);
        const cy = clamp((minY + maxY) * 0.46, 0.05, 0.95);
        out.push({
          box: { cx, cy, w: bw, h: bh },
          label: 'Speaker / Person',
          score: 0.92,
          kind: 'human',
        });
      }
    } catch {
      // ignore per-frame detector issue
    }
  }

  if (faceDet) {
    try {
      const faces = faceDet.detect(canvas);
      for (const det of faces.detections ?? []) {
        const bb = det.boundingBox;
        if (!bb) continue;
        const fx = (bb.originX + bb.width * 0.5) / w;
        const fy = (bb.originY + bb.height * 0.5) / h;
        const fw = clamp((bb.width / w) * 1.65, 0.08, 0.85);
        const fh = clamp((bb.height / h) * 2.2, 0.12, 0.9);
        // Shift slightly below face toward upper chest if not already matched to a pose
        const faceBox: NormBox = {
          cx: clamp(fx, 0.03, 0.97),
          cy: clamp(fy + (bb.height / h) * 0.35, 0.05, 0.95),
          w: fw,
          h: fh,
        };
        const matchesPose = out.some((p) => boxIoU(p.box, faceBox) > 0.25 || Math.hypot(p.box.cx - faceBox.cx, p.box.cy - faceBox.cy) < 0.12);
        if (!matchesPose) {
          out.push({
            box: faceBox,
            label: 'Person (Face)',
            score: det.categories?.[0]?.score ?? 0.85,
            kind: 'human',
          });
        }
      }
    } catch {
      // ignore
    }
  }

  // Sort by prominence (area * proximity to center)
  return out.sort((a, b) => {
    const scoreA = a.box.w * a.box.h * (1 - Math.abs(a.box.cx - 0.5) * 0.35);
    const scoreB = b.box.w * b.box.h * (1 - Math.abs(b.box.cx - 0.5) * 0.35);
    return scoreB - scoreA;
  });
}

function extractObjectBoxesFromCanvas(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  objDet: ObjectDetector | null,
): DetectedSubjectCandidate[] {
  if (!objDet) return [];
  const out: DetectedSubjectCandidate[] = [];
  try {
    const res = objDet.detect(canvas);
    for (const det of res.detections ?? []) {
      const bb = det.boundingBox;
      if (!bb) continue;
      const cat = det.categories?.[0];
      out.push({
        box: {
          cx: clamp((bb.originX + bb.width * 0.5) / w, 0.02, 0.98),
          cy: clamp((bb.originY + bb.height * 0.5) / h, 0.02, 0.98),
          w: clamp(bb.width / w, 0.04, 0.96),
          h: clamp(bb.height / h, 0.04, 0.96),
        },
        label: cat?.categoryName || 'Object',
        score: cat?.score ?? 0.6,
        kind: cat?.categoryName === 'person' ? 'human' : 'object',
      });
    }
  } catch {
    // ignore
  }
  return out;
}

/**
 * Detects people or objects in the current visual source frame so the user can click-pick a subject on Preview.
 */
export async function detectSubjectsInFrame(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  mode: 'human' | 'object' = 'human',
  onProgress?: VisionProgressCallback,
): Promise<DetectedSubjectCandidate[]> {
  if (typeof document === 'undefined' || !srcW || !srcH) return [];
  const { canvas, w, h } = drawFrameToWorkCanvas(source, srcW, srcH, 512);
  if (mode === 'human') {
    const [faceDet, poseDet] = await Promise.all([
      getFaceDetector(onProgress),
      getPoseLandmarker(onProgress),
    ]);
    return extractHumanBoxesFromCanvas(canvas, w, h, faceDet, poseDet);
  }
  const objDet = await getObjectDetector(onProgress);
  return extractObjectBoxesFromCanvas(canvas, w, h, objDet);
}

export interface TrackMotionOptions {
  sourceAsset: ResolvedMediaAsset;
  clipSourceStart: number;
  clipSourceEnd: number;
  clipSpeed?: number;
  speedKeyframes?: import('../types/project').KeyframePoint[];
  clipDuration: number;
  anchorLocalSec: number;
  direction?: 'full' | 'forward' | 'backward';
  initialBox?: NormBox;
  planeCorners?: PlanarQuadPoint[];
  sourceType?: MotionTrackSourceType;
  targetLabel?: string;
  engine: MotionTrackerEngine;
  sampleFps?: number;
  renderImageFrameInto?: (ctx: CanvasRenderingContext2D, w: number, h: number, localSec: number) => void;
  canvasAspect?: number;
  signal?: AbortSignal;
  onProgress?: VisionProgressCallback;
}

/**
 * Tracks a subject (drawn box, tight pixel patch, planar surface quad, brush region, or AI person/object) across an image or video clip.
 */
export async function trackClipMotion(
  opts: TrackMotionOptions,
): Promise<MotionTrackSample[]> {
  const {
    sourceAsset,
    clipSourceStart,
    clipSourceEnd,
    clipSpeed = 1,
    speedKeyframes,
    clipDuration,
    anchorLocalSec,
    direction = 'full',
    initialBox,
    planeCorners,
    sourceType = 'box',
    targetLabel,
    engine,
    sampleFps = 6,
    renderImageFrameInto,
    canvasAspect,
    signal,
    onProgress,
  } = opts;

  if (typeof document === 'undefined') return [];

  const dur = Math.max(0.25, clipDuration);
  const clampedAnchor = clamp(anchorLocalSec, 0, dur);
  const stepSec = 1 / clamp(sampleFps, 2, 15);
  const isPixelPatch = sourceType === 'pixel-patch';
  const isPlane = sourceType === 'plane';

  // If static un-animated image clip, emit planar/box anchor endpoints cleanly
  if (sourceAsset.kind === 'image' && !renderImageFrameInto) {
    const box = initialBox ?? { cx: 0.5, cy: 0.5, w: 0.32, h: 0.42 };
    const defaultCorners =
      planeCorners && planeCorners.length >= 4
        ? planeCorners
        : isPlane
          ? [
              { x: clamp(box.cx - box.w * 0.5, 0.01, 0.99), y: clamp(box.cy - box.h * 0.5, 0.01, 0.99) },
              { x: clamp(box.cx + box.w * 0.5, 0.01, 0.99), y: clamp(box.cy - box.h * 0.5, 0.01, 0.99) },
              { x: clamp(box.cx + box.w * 0.5, 0.01, 0.99), y: clamp(box.cy + box.h * 0.5, 0.01, 0.99) },
              { x: clamp(box.cx - box.w * 0.5, 0.01, 0.99), y: clamp(box.cy + box.h * 0.5, 0.01, 0.99) },
            ]
          : undefined;
    return [
      {
        time: 0,
        ...box,
        confidence: 1,
        rotationDeg: 0,
        scaleMul: 1,
        ...(defaultCorners ? { corners: defaultCorners } : {}),
      },
      {
        time: Number(dur.toFixed(3)),
        ...box,
        confidence: 1,
        rotationDeg: 0,
        scaleMul: 1,
        ...(defaultCorners ? { corners: defaultCorners } : {}),
      },
    ];
  }

  const videoEl = sourceAsset.source as HTMLVideoElement;
  const needHumanAi =
    !isPixelPatch && !isPlane && (engine === 'ai-human' || (engine === 'hybrid-ai' && !initialBox));
  const needObjAi = !isPixelPatch && !isPlane && (engine === 'ai-object' || engine === 'hybrid-ai');

  const [faceDet, poseDet, objDet] = await Promise.all([
    needHumanAi ? getFaceDetector(onProgress) : Promise.resolve(null),
    needHumanAi ? getPoseLandmarker(onProgress) : Promise.resolve(null),
    needObjAi ? getObjectDetector(onProgress) : Promise.resolve(null),
  ]);

  const effectiveAspect = Math.max(0.2, canvasAspect ?? (sourceAsset.width / Math.max(1, sourceAsset.height)));
  const workW = 288;
  const workH = Math.max(96, Math.round(workW / effectiveAspect));
  const lumaCanvas = document.createElement('canvas');
  lumaCanvas.width = workW;
  lumaCanvas.height = workH;
  const lumaCtx = lumaCanvas.getContext('2d', { willReadFrequently: true })!;

  const aiSize = 448;
  const aiW = sourceAsset.width >= sourceAsset.height ? aiSize : Math.round(aiSize * (sourceAsset.width / Math.max(1, sourceAsset.height)));
  const aiH = sourceAsset.width >= sourceAsset.height ? Math.round(aiSize / Math.max(0.2, sourceAsset.width / Math.max(1, sourceAsset.height))) : aiSize;
  const aiCanvas = document.createElement('canvas');
  aiCanvas.width = aiW;
  aiCanvas.height = aiH;
  const aiCtx = aiCanvas.getContext('2d')!;

  const mapLocalToSourceTime = (localSec: number): number => {
    const srcSpan = Math.max(0.1, clipSourceEnd - clipSourceStart);
    const hasSpeedRamp = Boolean(speedKeyframes && speedKeyframes.length > 0);
    const rawOffset = hasSpeedRamp
      ? integrateSpeedRamp(clipSpeed, speedKeyframes, localSec)
      : localSec * clipSpeed;
    return clipSourceStart + Math.min(srcSpan, Math.max(0, rawOffset));
  };

  const sampleAtLocalSec = async (
    localSec: number,
  ): Promise<{ luma: Float32Array; drawForAi: () => void }> => {
    if (sourceAsset.kind === 'image' && renderImageFrameInto) {
      lumaCtx.clearRect(0, 0, workW, workH);
      renderImageFrameInto(lumaCtx, workW, workH, localSec);
      const rgba = lumaCtx.getImageData(0, 0, workW, workH).data;
      const luma = rgbaToGrayDownsampled(rgba, workW, workH, workW, workH);
      const drawForAi = () => {
        aiCtx.clearRect(0, 0, aiW, aiH);
        renderImageFrameInto(aiCtx, aiW, aiH, localSec);
      };
      return { luma, drawForAi };
    }
    const srcTime = mapLocalToSourceTime(localSec);
    await syncVideoAssetToTime(videoEl, srcTime, true);
    lumaCtx.drawImage(videoEl, 0, 0, workW, workH);
    const rgba = lumaCtx.getImageData(0, 0, workW, workH).data;
    const luma = rgbaToGrayDownsampled(rgba, workW, workH, workW, workH);
    const drawForAi = () => {
      aiCtx.drawImage(videoEl, 0, 0, aiW, aiH);
    };
    return { luma, drawForAi };
  };

  // Resolve initial anchor ROI (use explicit user box/brush OR detect primary human/object at anchor frame)
  const anchorFrame = await sampleAtLocalSec(clampedAnchor);
  let anchorBox: NormBox | undefined = initialBox ? { ...initialBox } : undefined;
  let anchorLabel = targetLabel;
  if (!anchorBox) {
    anchorFrame.drawForAi();
    const humans = extractHumanBoxesFromCanvas(aiCanvas, aiW, aiH, faceDet, poseDet);
    if (humans.length > 0) {
      anchorBox = humans[0].box;
      anchorLabel = humans[0].label;
    } else {
      const objs = extractObjectBoxesFromCanvas(aiCanvas, aiW, aiH, objDet);
      if (objs.length > 0) {
        anchorBox = objs[0].box;
        anchorLabel = objs[0].label;
      }
    }
  }
  if (!anchorBox) {
    anchorBox = { cx: 0.5, cy: 0.45, w: 0.28, h: 0.45 };
  }

  const anchorTpl = extractLumaPatch(anchorFrame.luma, workW, workH, anchorBox);

  const forwardTimes: number[] = [];
  if (direction === 'full' || direction === 'forward') {
    for (let t = clampedAnchor + stepSec; t < dur - 0.01; t += stepSec) {
      forwardTimes.push(Number(t.toFixed(3)));
    }
    if (clampedAnchor < dur - 0.04) {
      forwardTimes.push(Number(dur.toFixed(3)));
    }
  }

  const backwardTimes: number[] = [];
  if (direction === 'full' || direction === 'backward') {
    for (let t = clampedAnchor - stepSec; t > 0.01; t -= stepSec) {
      backwardTimes.push(Number(t.toFixed(3)));
    }
    if (clampedAnchor > 0.04) {
      backwardTimes.push(0);
    }
  }

  const anchorCorners: PlanarQuadPoint[] | undefined =
    isPlane
      ? (planeCorners && planeCorners.length >= 4
          ? planeCorners.map((pt) => ({ ...pt }))
          : [
              { x: clamp(anchorBox.cx - anchorBox.w * 0.5, 0.01, 0.99), y: clamp(anchorBox.cy - anchorBox.h * 0.5, 0.01, 0.99) },
              { x: clamp(anchorBox.cx + anchorBox.w * 0.5, 0.01, 0.99), y: clamp(anchorBox.cy - anchorBox.h * 0.5, 0.01, 0.99) },
              { x: clamp(anchorBox.cx + anchorBox.w * 0.5, 0.01, 0.99), y: clamp(anchorBox.cy + anchorBox.h * 0.5, 0.01, 0.99) },
              { x: clamp(anchorBox.cx - anchorBox.w * 0.5, 0.01, 0.99), y: clamp(anchorBox.cy + anchorBox.h * 0.5, 0.01, 0.99) },
            ])
      : undefined;

  const totalSteps = 1 + forwardTimes.length + backwardTimes.length;
  let completedSteps = 1;

  const anchorSample: MotionTrackSample = {
    time: Number(clampedAnchor.toFixed(3)),
    cx: anchorBox.cx,
    cy: anchorBox.cy,
    w: anchorBox.w,
    h: anchorBox.h,
    confidence: 1,
    rotationDeg: 0,
    scaleMul: 1,
    ...(anchorCorners ? { corners: anchorCorners.map((c) => ({ ...c })) } : {}),
  };

  const trackPass = async (times: number[]): Promise<MotionTrackSample[]> => {
    const passSamples: MotionTrackSample[] = [];
    let curBox: NormBox = { ...anchorBox! };
    let curCorners = anchorCorners ? anchorCorners.map((c) => ({ ...c })) : undefined;
    let prevLuma = anchorFrame.luma;
    let curTpl = anchorTpl;

    for (let i = 0; i < times.length; i++) {
      if (signal?.aborted) break;
      const t = times[i];
      completedSteps++;
      onProgress?.({
        progress: clamp(0.2 + (completedSteps / Math.max(1, totalSteps)) * 0.78, 0.2, 0.98),
        message: `Tracking ${anchorLabel || (isPlane ? 'plane' : isPixelPatch ? 'pixels' : 'subject')} (${completedSteps}/${totalSteps} frames)…`,
        activeModel: engine,
      });

      const frame = await sampleAtLocalSec(t);
      const cutScore = detectFrameCutScore(prevLuma, frame.luma);
      const isCut = cutScore > 0.34;

      if (isPlane && anchorCorners && curCorners) {
        const qMatch = trackPlanarQuadFrame(
          prevLuma,
          frame.luma,
          workW,
          workH,
          anchorCorners,
          curCorners,
          anchorFrame.luma,
        );
        const planar = computePlanarTransformFromCorners(anchorCorners, qMatch.corners);
        curCorners = qMatch.corners;
        curBox = { cx: planar.cx, cy: planar.cy, w: planar.w, h: planar.h };
        prevLuma = frame.luma;
        passSamples.push({
          time: t,
          cx: Number(planar.cx.toFixed(4)),
          cy: Number(planar.cy.toFixed(4)),
          w: Number(planar.w.toFixed(4)),
          h: Number(planar.h.toFixed(4)),
          rotationDeg: planar.rotationDeg,
          scaleMul: planar.scaleMul,
          corners: qMatch.corners.map((pt) => ({ ...pt })),
          confidence: Number(qMatch.confidence.toFixed(3)),
          ...(isCut ? { isCut: true } : {}),
        });
        continue;
      }

      // 1. Optical-flow patch prediction (exact fine correlation for boxes & tiny pixel patches!)
      const flowMatch =
        engine === 'ai-human' && !isPixelPatch
          ? null
          : computeTrackPatchMatch(
              frame.luma,
              workW,
              workH,
              curBox,
              curTpl.patch,
              curTpl.pw,
              curTpl.ph,
              anchorTpl.patch,
            );

      let nextBox: NormBox = flowMatch ? flowMatch.nextBox : { ...curBox };
      let confidence = flowMatch ? flowMatch.confidence : 0.7;

      // 2. AI guidance / re-acquisition (skipped on dedicated tight pixel patches like a shirt button)
      const runAiThisStep =
        !isPixelPatch &&
        (engine === 'ai-human' ||
          engine === 'ai-object' ||
          (engine === 'hybrid-ai' && (isCut || i % 3 === 0 || confidence < 0.58)));

      if (runAiThisStep && (faceDet || poseDet || objDet)) {
        frame.drawForAi();
        let candidates: DetectedSubjectCandidate[] = [];
        if (engine === 'ai-human' || (faceDet || poseDet)) {
          candidates = extractHumanBoxesFromCanvas(aiCanvas, aiW, aiH, faceDet, poseDet);
        }
        if (
          (engine === 'ai-object' || (engine === 'hybrid-ai' && candidates.length === 0)) &&
          objDet
        ) {
          candidates = candidates.concat(extractObjectBoxesFromCanvas(aiCanvas, aiW, aiH, objDet));
        }

        if (candidates.length > 0) {
          // Pick best candidate consistent with label/distance/size
          let bestCand: DetectedSubjectCandidate | null = null;
          let bestMetric = -Infinity;
          for (const c of candidates) {
            const dist = Math.hypot(c.box.cx - nextBox.cx, c.box.cy - nextBox.cy);
            const iou = boxIoU(c.box, nextBox);
            const labelMatch =
              anchorLabel && c.label.toLowerCase().includes(anchorLabel.toLowerCase()) ? 0.25 : 0;
            const sizeRatio =
              Math.max(c.box.w, nextBox.w) / Math.max(0.03, Math.min(c.box.w, nextBox.w));
            // For custom small sub-object boxes in hybrid-ai, ignore whole-frame mismatches
            if (engine === 'hybrid-ai' && initialBox && sizeRatio > 1.85 && iou < 0.2) {
              continue;
            }
            const metric =
              iou * 2.0 + c.score * 0.45 + labelMatch - dist * (isCut ? 0.45 : 1.6);
            if (metric > bestMetric) {
              bestMetric = metric;
              bestCand = c;
            }
          }

          if (bestCand && bestMetric > -0.25) {
            if (engine === 'ai-human' || isCut || confidence < 0.45) {
              nextBox = { ...bestCand.box };
            } else {
              // Gentle hybrid blend prevents box jitter & drift
              nextBox = {
                cx: nextBox.cx * 0.45 + bestCand.box.cx * 0.55,
                cy: nextBox.cy * 0.45 + bestCand.box.cy * 0.55,
                w: nextBox.w * 0.7 + bestCand.box.w * 0.3,
                h: nextBox.h * 0.7 + bestCand.box.h * 0.3,
              };
            }
            confidence = Math.max(confidence, bestCand.score);
          }
        }
      }

      if (confidence > 0.65 && !isCut) {
        curTpl = extractLumaPatch(frame.luma, workW, workH, nextBox);
      }
      curBox = nextBox;
      prevLuma = frame.luma;

      passSamples.push({
        time: t,
        cx: Number(nextBox.cx.toFixed(4)),
        cy: Number(nextBox.cy.toFixed(4)),
        w: Number(nextBox.w.toFixed(4)),
        h: Number(nextBox.h.toFixed(4)),
        confidence: Number(confidence.toFixed(3)),
        ...(isCut ? { isCut: true } : {}),
      });
    }
    return passSamples;
  };

  const forwardSamples = await trackPass(forwardTimes);
  const backwardSamples = await trackPass(backwardTimes);

  const combined = [...backwardSamples, anchorSample, ...forwardSamples].sort(
    (a, b) => a.time - b.time,
  );
  onProgress?.({ progress: 1, message: 'Tracking complete.', activeModel: engine });
  return combined;
}

/**
 * Generates an alpha-channel HTMLCanvasElement masking humans (`SelfieSegmenter`) from `sourceCanvas`.
 */
export async function computeAutoHumanMaskFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  threshold = 0.5,
  onProgress?: VisionProgressCallback,
): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined') return null;
  const seg = await getImageSegmenter(onProgress);
  if (!seg) return null;

  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (!w || !h) return null;

  let result: ReturnType<typeof seg.segment> | null = null;
  try {
    result = seg.segment(sourceCanvas);
    const masks = result.confidenceMasks ?? [];
    if (masks.length === 0) return null;
    const labels = seg.getLabels?.() ?? [];
    let fgIdx = 0;
    if (masks.length > 1) {
      const posIdx = labels.findIndex((l: string) => /person|human|selfie|foreground/i.test(l));
      if (posIdx >= 0) {
        fgIdx = posIdx;
      } else {
        const nonBgIdx = labels.findIndex((l: string) => l && !/background/i.test(l));
        fgIdx = nonBgIdx >= 0 ? nonBgIdx : 1;
      }
    }
    const chosen = masks[fgIdx] ?? masks[0];
    const mw = chosen.width;
    const mh = chosen.height;
    const floats = chosen.getAsFloat32Array();

    const outCanvas = document.createElement('canvas');
    outCanvas.width = mw;
    outCanvas.height = mh;
    const outCtx = outCanvas.getContext('2d')!;
    const imgData = outCtx.createImageData(mw, mh);
    const d = imgData.data;

    const softLo = clamp(threshold - 0.08, 0.02, 0.92);
    const softHi = clamp(threshold + 0.08, softLo + 0.04, 0.99);
    const invSpan = 1 / (softHi - softLo);

    for (let i = 0; i < mw * mh; i++) {
      const p = floats[i] ?? 0;
      const alphaNorm = clamp((p - softLo) * invSpan, 0, 1);
      const a = Math.round(alphaNorm * 255);
      const j = i * 4;
      d[j] = 255;
      d[j + 1] = 255;
      d[j + 2] = 255;
      d[j + 3] = a;
    }
    outCtx.putImageData(imgData, 0, 0);
    return outCanvas;
  } catch {
    return null;
  } finally {
    try {
      result?.close();
    } catch {
      // ignore
    }
  }
}

/**
 * Schedules background Auto-Human mask generation for a single timeline frame (used during live preview).
 */
export function ensureAutoHumanMaskFrameAsync(
  clipId: string,
  timelineSec: number,
  aspectRatio: AspectRatio,
  threshold: number,
  captureCanvasFn: () => HTMLCanvasElement | null,
): void {
  const bucket = quantizeMaskTimeMs(timelineSec, 15);
  const key = buildAutoHumanMaskKey(clipId, bucket, threshold, aspectRatio);
  if (getCachedAutoHumanMask(key) || getAutoHumanInflight(key)) return;

  const cap = captureCanvasFn();
  if (!cap) return;

  const p = computeAutoHumanMaskFromCanvas(cap, threshold)
    .then((maskCanvas) => {
      if (maskCanvas) {
        putCachedAutoHumanMask(key, maskCanvas);
        notifyMaskCacheReady();
      }
      return maskCanvas;
    })
    .finally(() => {
      setAutoHumanInflight(key, null);
    });
  setAutoHumanInflight(key, p);
}

function perceptualRgbDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
}

function sampleDistinctSeedColors(
  srcRgba: Uint8ClampedArray,
  w: number,
  h: number,
  pts: ClipMaskPromptPoint[],
  maxSeeds = 24,
): Array<[number, number, number]> {
  const seeds: Array<[number, number, number]> = [];
  if (pts.length === 0) return seeds;
  const step = Math.max(1, Math.floor(pts.length / maxSeeds));
  for (let i = 0; i < pts.length; i += step) {
    const cx = clamp(Math.round(pts[i].x * w), 0, w - 1);
    const cy = clamp(Math.round(pts[i].y * h), 0, h - 1);
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = clamp(cy + dy, 0, h - 1);
      for (let dx = -1; dx <= 1; dx++) {
        const xx = clamp(cx + dx, 0, w - 1);
        const idx = (yy * w + xx) * 4;
        sr += srcRgba[idx];
        sg += srcRgba[idx + 1];
        sb += srcRgba[idx + 2];
        cnt++;
      }
    }
    const r = sr / cnt;
    const g = sg / cnt;
    const b = sb / cnt;
    const duplicate = seeds.some((s) => perceptualRgbDist(r, g, b, s[0], s[1], s[2]) < 12);
    if (!duplicate || seeds.length === 0) {
      seeds.push([r, g, b]);
    }
    if (seeds.length >= maxSeeds) break;
  }
  return seeds;
}

/**
 * Cleans an alpha mask array in place: punches explicit negative brush regions, prunes disconnected
 * stray background blobs when positive brush strokes exist, fills tiny interior pinholes, and keeps
 * core subject alpha solidly opaque (`255`) with a crisp 1px anti-aliased perimeter.
 */
export function refineSubjectAlphaMatte(
  alpha: Uint8Array,
  w: number,
  h: number,
  posPts: ClipMaskPromptPoint[],
  negPts: ClipMaskPromptPoint[],
): void {
  const total = w * h;
  if (total === 0) return;

  // 1. Explicit negative brush punch-out
  const negRad = Math.max(3, Math.round(Math.min(w, h) * 0.02));
  const negRadSq = negRad * negRad;
  for (const np of negPts) {
    const cx = clamp(Math.round(np.x * w), 0, w - 1);
    const cy = clamp(Math.round(np.y * h), 0, h - 1);
    const y0 = Math.max(0, cy - negRad);
    const y1 = Math.min(h - 1, cy + negRad);
    const x0 = Math.max(0, cx - negRad);
    const x1 = Math.min(w - 1, cx + negRad);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (d2 <= negRadSq) {
          alpha[y * w + x] = 0;
        }
      }
    }
  }

  // 2. Keep connected foreground components touched by positive prompt points (prunes stray islands)
  if (posPts.length > 0) {
    const keep = new Uint8Array(total);
    const queue = new Int32Array(total);
    let qHead = 0;
    let qTail = 0;
    const hitRad = Math.max(4, Math.round(Math.min(w, h) * 0.025));

    for (const pp of posPts) {
      const cx = clamp(Math.round(pp.x * w), 0, w - 1);
      const cy = clamp(Math.round(pp.y * h), 0, h - 1);
      for (let y = Math.max(0, cy - hitRad); y <= Math.min(h - 1, cy + hitRad); y++) {
        for (let x = Math.max(0, cx - hitRad); x <= Math.min(w - 1, cx + hitRad); x++) {
          const idx = y * w + x;
          if (alpha[idx] >= 96 && !keep[idx]) {
            keep[idx] = 1;
            queue[qTail++] = idx;
          }
        }
      }
    }

    if (qTail > 0) {
      while (qHead < qTail) {
        const idx = queue[qHead++];
        const x = idx % w;
        const y = (idx - x) / w;
        if (x > 0) {
          const n = idx - 1;
          if (alpha[n] >= 64 && !keep[n]) {
            keep[n] = 1;
            queue[qTail++] = n;
          }
        }
        if (x + 1 < w) {
          const n = idx + 1;
          if (alpha[n] >= 64 && !keep[n]) {
            keep[n] = 1;
            queue[qTail++] = n;
          }
        }
        if (y > 0) {
          const n = idx - w;
          if (alpha[n] >= 64 && !keep[n]) {
            keep[n] = 1;
            queue[qTail++] = n;
          }
        }
        if (y + 1 < h) {
          const n = idx + w;
          if (alpha[n] >= 64 && !keep[n]) {
            keep[n] = 1;
            queue[qTail++] = n;
          }
        }
      }
      for (let i = 0; i < total; i++) {
        if (!keep[i]) alpha[i] = 0;
      }
    }
  }

  // 3. Morphological hole-fill & speckle cleanup -> solid 255 core, 1px crisp AA edge, 0 background
  const bin = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    bin[i] = alpha[i] >= 128 ? 1 : 0;
  }
  const clean = new Uint8Array(bin);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const sum8 =
        bin[idx - w - 1] +
        bin[idx - w] +
        bin[idx - w + 1] +
        bin[idx - 1] +
        bin[idx + 1] +
        bin[idx + w - 1] +
        bin[idx + w] +
        bin[idx + w + 1];
      if (bin[idx] === 0 && sum8 >= 5) clean[idx] = 1;
      else if (bin[idx] === 1 && sum8 <= 2) clean[idx] = 0;
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (clean[idx] === 0) {
        alpha[idx] = 0;
        continue;
      }
      const nCount =
        (x > 0 ? clean[idx - 1] : 1) +
        (x + 1 < w ? clean[idx + 1] : 1) +
        (y > 0 ? clean[idx - w] : 1) +
        (y + 1 < h ? clean[idx + w] : 1);
      if (nCount === 4) {
        alpha[idx] = 255;
      } else {
        alpha[idx] = alpha[idx] >= 200 ? 225 : 192;
      }
    }
  }
}

/**
 * Edge-aware geodesic connected-region segmentation fallback when neural models are unavailable.
 * Grows strictly outward from positive brush seeds across low-contrast connected regions so the
 * segmented subject stays solidly opaque (`255`) while disconnected backgrounds remain `0`.
 */
export function segmentStrokeFallbackMask(
  srcRgba: Uint8ClampedArray,
  w: number,
  h: number,
  points: ClipMaskPromptPoint[],
): Uint8Array {
  const total = Math.max(0, w * h);
  const alpha = new Uint8Array(total);
  if (w <= 0 || h <= 0) return alpha;

  const posPts = points.filter((p) => p.label === 1);
  const negPts = points.filter((p) => p.label === 0);
  if (posPts.length === 0) return alpha;

  const posSeeds = sampleDistinctSeedColors(srcRgba, w, h, posPts, 24);
  const negSeeds = sampleDistinctSeedColors(srcRgba, w, h, negPts, 24);
  const hasNeg = negSeeds.length > 0;

  // Hard exclusion around negative strokes so flood never crosses negative exclusion brush lines
  const blocked = new Uint8Array(total);
  const negClearR = Math.max(4, Math.round(Math.min(w, h) * 0.024));
  const negClearSq = negClearR * negClearR;
  for (const np of negPts) {
    const cx = clamp(Math.round(np.x * w), 0, w - 1);
    const cy = clamp(Math.round(np.y * h), 0, h - 1);
    for (let y = Math.max(0, cy - negClearR); y <= Math.min(h - 1, cy + negClearR); y++) {
      for (let x = Math.max(0, cx - negClearR); x <= Math.min(w - 1, cx + negClearR); x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= negClearSq) {
          blocked[y * w + x] = 1;
        }
      }
    }
  }

  // Precompute minimum perceptual color distance to any distinct positive/negative seed color
  const fgDist = new Float32Array(total);
  const bgDist = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const j = i * 4;
    const r = srcRgba[j];
    const g = srcRgba[j + 1];
    const b = srcRgba[j + 2];
    let bestFg = 255;
    for (let s = 0; s < posSeeds.length; s++) {
      const seed = posSeeds[s];
      const d = perceptualRgbDist(r, g, b, seed[0], seed[1], seed[2]);
      if (d < bestFg) bestFg = d;
    }
    fgDist[i] = bestFg;

    if (hasNeg) {
      let bestBg = 255;
      for (let s = 0; s < negSeeds.length; s++) {
        const seed = negSeeds[s];
        const d = perceptualRgbDist(r, g, b, seed[0], seed[1], seed[2]);
        if (d < bestBg) bestBg = d;
      }
      bgDist[i] = bestBg;
    }
  }

  // 64-bucket bounded geodesic flood from positive prompt points
  const MAX_COST = 92;
  const NUM_BUCKETS = 64;
  const costs = new Float32Array(total).fill(1e9);
  const buckets: number[][] = Array.from({ length: NUM_BUCKETS + 1 }, () => []);
  const pushNode = (idx: number, cost: number) => {
    if (cost > MAX_COST || cost >= costs[idx]) return;
    costs[idx] = cost;
    const b = Math.min(NUM_BUCKETS, Math.floor((cost / MAX_COST) * NUM_BUCKETS));
    buckets[b].push(idx);
  };

  const seedR = Math.max(2, Math.round(Math.min(w, h) * 0.012));
  const seedRSq = seedR * seedR;
  for (const pp of posPts) {
    const cx = clamp(Math.round(pp.x * w), 0, w - 1);
    const cy = clamp(Math.round(pp.y * h), 0, h - 1);
    const centerIdx = cy * w + cx;
    if (!blocked[centerIdx]) {
      pushNode(centerIdx, 0);
    }
    for (let y = Math.max(0, cy - seedR); y <= Math.min(h - 1, cy + seedR); y++) {
      for (let x = Math.max(0, cx - seedR); x <= Math.min(w - 1, cx + seedR); x++) {
        const idx = y * w + x;
        if (blocked[idx] || (x - cx) * (x - cx) + (y - cy) * (y - cy) > seedRSq) continue;
        if (fgDist[idx] <= 36) {
          pushNode(idx, fgDist[idx] * 0.15);
        }
      }
    }
  }

  // Resolution-normalized base step so uniform regions traverse cleanly regardless of canvas size
  const baseStep = 64 / Math.max(120, Math.min(w, h));
  const dxArr = [-1, 1, 0, 0, -1, 1, -1, 1];
  const dyArr = [0, 0, -1, 1, -1, -1, 1, 1];

  for (let b = 0; b <= NUM_BUCKETS; b++) {
    const bucket = buckets[b];
    for (let q = 0; q < bucket.length; q++) {
      const idx = bucket[q];
      const curCost = costs[idx];
      if (Math.min(NUM_BUCKETS, Math.floor((curCost / MAX_COST) * NUM_BUCKETS)) > b) continue;

      const x = idx % w;
      const y = (idx - x) / w;
      const u4 = idx * 4;
      const ur = srcRgba[u4];
      const ug = srcRgba[u4 + 1];
      const ub = srcRgba[u4 + 2];

      for (let dir = 0; dir < 8; dir++) {
        const nx = x + dxArr[dir];
        const ny = y + dyArr[dir];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (blocked[nIdx]) continue;

        const dFg = fgDist[nIdx];
        if (dFg > 62) continue;
        if (hasNeg && bgDist[nIdx] + 6 < dFg) continue;

        const v4 = nIdx * 4;
        const edge = perceptualRgbDist(ur, ug, ub, srcRgba[v4], srcRgba[v4 + 1], srcRgba[v4 + 2]);
        const colPen = dFg > 20 ? Math.pow((dFg - 20) / 18, 1.45) * 4.5 : 0;
        const negPen = hasNeg ? Math.max(0, (dFg - bgDist[nIdx] + 10) * 1.05) : 0;
        const diagMul = dir >= 4 ? 1.35 : 1;
        const stepCost = diagMul * (baseStep + colPen + Math.max(0, edge - 11) * 0.34 + negPen * 0.45);
        pushNode(nIdx, curCost + stepCost);
      }
    }
  }

  for (let i = 0; i < total; i++) {
    alpha[i] = !blocked[i] && costs[i] <= MAX_COST ? 255 : 0;
  }

  refineSubjectAlphaMatte(alpha, w, h, posPts, negPts);
  return alpha;
}

function alphaArrayToMaskCanvas(alpha: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d')!;
  const imgData = outCtx.createImageData(w, h);
  const d = imgData.data;
  const total = w * h;
  for (let i = 0; i < total; i++) {
    const j = i * 4;
    d[j] = 255;
    d[j + 1] = 255;
    d[j + 2] = 255;
    d[j + 3] = alpha[i];
  }
  outCtx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Local edge-aware geodesic region fallback when offline / AI model download is unavailable.
 */
function fallbackStrokeSegmentation(
  sourceCanvas: HTMLCanvasElement,
  points: ClipMaskPromptPoint[],
): HTMLCanvasElement {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true })!;
  const srcData = ctx.getImageData(0, 0, w, h).data;
  const alpha = segmentStrokeFallbackMask(srcData, w, h, points);
  return alphaArrayToMaskCanvas(alpha, w, h);
}

/**
 * Segments a specific subject from user brush strokes / prompt points using MediaPipe MagicTouch (`InteractiveSegmenter`)
 * or HuggingFace Transformers SlimSAM (`SamModel`), returning a clean alpha PNG data URL + bounding box.
 */
export async function segmentSpecificSubjectFromPrompts(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  strokes: Array<{ isPositive: boolean; points: Array<{ x: number; y: number }> }>,
  opts: {
    clipId: string;
    cacheTimeKey?: number;
    backend?: 'mediapipe' | 'sam';
    onProgress?: VisionProgressCallback;
  },
): Promise<{
  maskCanvas: HTMLCanvasElement;
  maskDataUrl: string;
  maskWidth: number;
  maskHeight: number;
  anchor: NormBox;
  prompts: ClipMaskPromptPoint[];
  usedEngine: 'mediapipe' | 'sam' | 'local-fallback';
}> {
  const { canvas, w, h } = drawFrameToWorkCanvas(source, srcW, srcH, 512);
  const flatPrompts: ClipMaskPromptPoint[] = [];
  for (const s of strokes) {
    // Subsample stroke points evenly for fast decoder prompts
    const step = Math.max(1, Math.floor(s.points.length / 8));
    for (let i = 0; i < s.points.length; i += step) {
      flatPrompts.push({
        x: clamp(s.points[i].x, 0, 1),
        y: clamp(s.points[i].y, 0, 1),
        label: s.isPositive ? 1 : 0,
      });
    }
  }

  let alphaCanvas: HTMLCanvasElement | null = null;
  let usedEngine: 'mediapipe' | 'sam' | 'local-fallback' = 'local-fallback';

  // Option 1: HuggingFace Transformers SlimSAM when specifically chosen
  if (opts.backend === 'sam' && flatPrompts.length > 0) {
    try {
      const sam = await getSamBundle(opts.onProgress);
      if (sam) {
        opts.onProgress?.({
          progress: 0.45,
          message: 'Running SlimSAM image encoder & prompt mask decoder…',
          activeModel: 'SlimSAM',
        });
        const imgUrl = canvas.toDataURL('image/png');
        const rawImage = await sam.RawImage.fromURL(imgUrl);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const processor = sam.processor as any;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = sam.model as any;
        const embKey = `${opts.clipId}:${Math.round((opts.cacheTimeKey ?? 0) * 10)}:${w}x${h}`;

        const inputPoints = [flatPrompts.slice(0, 16).map((p) => [p.x * w, p.y * h])];
        const inputLabels = [flatPrompts.slice(0, 16).map((p) => p.label)];
        const inputs = await processor(rawImage, {
          input_points: [inputPoints],
          input_labels: [inputLabels],
        });

        let cachedEmb = samEmbeddingCache.get(embKey);
        if (!cachedEmb && typeof model.get_image_embeddings === 'function') {
          const embs = await model.get_image_embeddings({ pixel_values: inputs.pixel_values });
          cachedEmb = {
            image_embeddings: embs.image_embeddings,
            image_positional_embeddings: embs.image_positional_embeddings,
            original_sizes: inputs.original_sizes,
            reshaped_input_sizes: inputs.reshaped_input_sizes,
          };
          if (samEmbeddingCache.size > 8) {
            const first = samEmbeddingCache.keys().next().value;
            if (first) samEmbeddingCache.delete(first);
          }
          samEmbeddingCache.set(embKey, cachedEmb);
        }

        const outputs = cachedEmb
          ? await model({
              image_embeddings: cachedEmb.image_embeddings,
              image_positional_embeddings: cachedEmb.image_positional_embeddings,
              input_points: inputs.input_points,
              input_labels: inputs.input_labels,
            })
          : await model(inputs);

        const masks = await processor.post_process_masks(
          outputs.pred_masks,
          inputs.original_sizes,
          inputs.reshaped_input_sizes,
        );
        const scores = outputs.iou_scores?.data as Float32Array | undefined;
        let bestMaskIdx = 0;
        if (scores && scores.length >= 3) {
          if (scores[1] > scores[bestMaskIdx]) bestMaskIdx = 1;
          if (scores[2] > scores[bestMaskIdx]) bestMaskIdx = 2;
        }
        const maskTensor = masks[0]; // [1, 3, H, W] or [3, H, W]
        const dims: number[] = maskTensor.dims;
        const mh = dims[dims.length - 2] ?? h;
        const mw = dims[dims.length - 1] ?? w;
        const offset = bestMaskIdx * mw * mh;
        const rawMaskData = maskTensor.data;

        const out = document.createElement('canvas');
        out.width = mw;
        out.height = mh;
        const outCtx = out.getContext('2d')!;
        const imgData = outCtx.createImageData(mw, mh);
        const d = imgData.data;
        for (let i = 0; i < mw * mh; i++) {
          const v = Number(rawMaskData[offset + i]) > 0 ? 255 : 0;
          const j = i * 4;
          d[j] = 255;
          d[j + 1] = 255;
          d[j + 2] = 255;
          d[j + 3] = v;
        }
        outCtx.putImageData(imgData, 0, 0);
        alphaCanvas = out;
        usedEngine = 'sam';
      }
    } catch {
      alphaCanvas = null;
    }
  }

  const posPrompts = flatPrompts.filter((p) => p.label === 1);
  const negPrompts = flatPrompts.filter((p) => p.label === 0);

  // Option 2: Fast MediaPipe InteractiveSegmenter (MagicTouch)
  if (!alphaCanvas) {
    try {
      const mp = await loadMpModule();
      const seg = await getInteractiveSegmenter(opts.onProgress);
      if (seg) {
        opts.onProgress?.({
          progress: 0.65,
          message: 'Extracting subject mask with MediaPipe MagicTouch…',
          activeModel: 'MagicTouch',
        });
        const srcCtx = canvas.getContext('2d', { willReadFrequently: true });
        const imgInput = srcCtx ? srcCtx.getImageData(0, 0, w, h) : canvas;
        seg.setImage(imgInput);
        // MediaPipe @mediapipe/tasks-vision omits BrushMode enum from runtime JS exports (POSITIVE=1, NEGATIVE=2)
        const brushPositive = mp.BrushMode?.POSITIVE ?? 1;
        const brushNegative = mp.BrushMode?.NEGATIVE ?? 2;
        const mpStrokes = strokes
          .filter((s) => s.points.length > 0)
          .map((s) => ({
            brushMode: s.isPositive ? brushPositive : brushNegative,
            point: s.points.map((pt) => ({ x: clamp(pt.x, 0, 1), y: clamp(pt.y, 0, 1) })),
            isCompleted: true,
          }));
        const mpMask = seg.segment(mpStrokes);
        const mw = mpMask.width;
        const mh = mpMask.height;
        const floats = mpMask.hasFloat32Array() ? mpMask.getAsFloat32Array() : null;
        const uints = !floats ? mpMask.getAsUint8Array() : null;
        try {
          mpMask.close();
        } catch {
          // ignore
        }

        const total = mw * mh;
        const alphaBytes = new Uint8Array(total);
        for (let i = 0; i < total; i++) {
          alphaBytes[i] = floats
            ? Math.round(clamp((floats[i] - 0.44) / 0.12, 0, 1) * 255)
            : uints && uints[i] > 0
              ? 255
              : 0;
        }

        refineSubjectAlphaMatte(alphaBytes, mw, mh, posPrompts, negPrompts);

        let fgCount = 0;
        for (let i = 0; i < total; i++) {
          if (alphaBytes[i] >= 128) fgCount++;
        }
        const coverage = total > 0 ? fgCount / total : 0;
        if (coverage > 0.002 && coverage < 0.94) {
          alphaCanvas = alphaArrayToMaskCanvas(alphaBytes, mw, mh);
          usedEngine = 'mediapipe';
        }
      }
    } catch {
      alphaCanvas = null;
    }
  }

  // Option 3: SelfieSegmenter human prior when user brushed predominantly over a person and MagicTouch failed
  if (!alphaCanvas && posPrompts.length > 0) {
    try {
      const spanX = Math.max(...posPrompts.map((p) => p.x)) - Math.min(...posPrompts.map((p) => p.x));
      const spanY = Math.max(...posPrompts.map((p) => p.y)) - Math.min(...posPrompts.map((p) => p.y));
      if (spanX >= 0.1 || spanY >= 0.12 || posPrompts.length >= 3) {
        const humanCanvas = await computeAutoHumanMaskFromCanvas(canvas, 0.5, opts.onProgress);
        if (humanCanvas) {
          const hw = humanCanvas.width;
          const hh = humanCanvas.height;
          const hCtx = humanCanvas.getContext('2d', { willReadFrequently: true })!;
          const hRgba = hCtx.getImageData(0, 0, hw, hh).data;
          let posHits = 0;
          for (const pp of posPrompts) {
            const px = clamp(Math.round(pp.x * hw), 0, hw - 1);
            const py = clamp(Math.round(pp.y * hh), 0, hh - 1);
            if (hRgba[(py * hw + px) * 4 + 3] >= 140) posHits++;
          }
          const negInsideCore = negPrompts.some((np) => {
            const px = clamp(Math.round(np.x * hw), 0, hw - 1);
            const py = clamp(Math.round(np.y * hh), 0, hh - 1);
            return hRgba[(py * hw + px) * 4 + 3] >= 200;
          });
          if (!negInsideCore && posHits / posPrompts.length >= 0.55) {
            const total = hw * hh;
            const alphaBytes = new Uint8Array(total);
            for (let i = 0; i < total; i++) {
              alphaBytes[i] = hRgba[i * 4 + 3];
            }
            refineSubjectAlphaMatte(alphaBytes, hw, hh, posPrompts, negPrompts);
            alphaCanvas = alphaArrayToMaskCanvas(alphaBytes, hw, hh);
            usedEngine = 'mediapipe';
          }
        }
      }
    } catch {
      alphaCanvas = null;
    }
  }

  // Option 4: Local edge-aware geodesic segmentation fallback
  if (!alphaCanvas) {
    alphaCanvas = fallbackStrokeSegmentation(canvas, flatPrompts);
    usedEngine = 'local-fallback';
  }

  const outCtx = alphaCanvas.getContext('2d', { willReadFrequently: true })!;
  const rawRgba = outCtx.getImageData(0, 0, alphaCanvas.width, alphaCanvas.height).data;
  const anchor = computeMaskCentroidAndBox(
    rawRgba,
    alphaCanvas.width,
    alphaCanvas.height,
    0.5,
    true,
  ) ?? { cx: 0.5, cy: 0.5, w: 0.4, h: 0.4 };

  opts.onProgress?.({ progress: 1, message: 'Subject mask extracted.', activeModel: usedEngine });
  return {
    maskCanvas: alphaCanvas,
    maskDataUrl: alphaCanvas.toDataURL('image/png'),
    maskWidth: alphaCanvas.width,
    maskHeight: alphaCanvas.height,
    anchor,
    prompts: flatPrompts,
    usedEngine,
  };
}

/**
 * Computes frame-to-frame warped prompt strokes (`+` interior silhouette core, `-` exterior border)
 * from a previous frame's segmented alpha mask and updated motion-tracked bounding box so
 * MagicTouch / SlimSAM re-segments turns, arm motion, and perspective rotation cleanly every frame.
 */
export function buildFollowPromptStrokesFromAlpha(
  alphaRgba: Uint8ClampedArray,
  alphaW: number,
  alphaH: number,
  prevBox: NormBox,
  nextBox: NormBox,
): Array<{ isPositive: boolean; points: Array<{ x: number; y: number }> }> {
  const posPts: Array<{ x: number; y: number }> = [];
  const xMin = Math.max(0, Math.floor((prevBox.cx - prevBox.w * 0.5) * alphaW));
  const xMax = Math.min(alphaW - 1, Math.ceil((prevBox.cx + prevBox.w * 0.5) * alphaW));
  const yMin = Math.max(0, Math.floor((prevBox.cy - prevBox.h * 0.5) * alphaH));
  const yMax = Math.min(alphaH - 1, Math.ceil((prevBox.cy + prevBox.h * 0.5) * alphaH));

  const boxSpanW = Math.max(1, xMax - xMin);
  const boxSpanH = Math.max(1, yMax - yMin);
  const sx = prevBox.w > 0.02 ? nextBox.w / prevBox.w : 1;
  const sy = prevBox.h > 0.02 ? nextBox.h / prevBox.h : 1;

  // Sample 5x5 core interior points that lie inside the eroded previous silhouette
  const grid = 5;
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const px = Math.min(alphaW - 1, Math.max(0, Math.round(xMin + ((gx + 0.5) / grid) * boxSpanW)));
      const py = Math.min(alphaH - 1, Math.max(0, Math.round(yMin + ((gy + 0.5) / grid) * boxSpanH)));
      const aCenter = alphaRgba[(py * alphaW + px) * 4 + 3];
      if (aCenter < 170) continue;
      // Ensure point is not on the immediate 2px rim
      const lx = Math.max(0, px - 2);
      const rx = Math.min(alphaW - 1, px + 2);
      const uy = Math.max(0, py - 2);
      const dy = Math.min(alphaH - 1, py + 2);
      if (
        alphaRgba[(py * alphaW + lx) * 4 + 3] < 110 ||
        alphaRgba[(py * alphaW + rx) * 4 + 3] < 110 ||
        alphaRgba[(uy * alphaW + px) * 4 + 3] < 110 ||
        alphaRgba[(dy * alphaW + px) * 4 + 3] < 110
      ) {
        continue;
      }
      const normX = clamp(nextBox.cx + (px / alphaW - prevBox.cx) * sx, 0.01, 0.99);
      const normY = clamp(nextBox.cy + (py / alphaH - prevBox.cy) * sy, 0.01, 0.99);
      posPts.push({ x: normX, y: normY });
    }
  }

  if (posPts.length === 0) {
    posPts.push(
      { x: clamp(nextBox.cx, 0.02, 0.98), y: clamp(nextBox.cy, 0.02, 0.98) },
      { x: clamp(nextBox.cx, 0.02, 0.98), y: clamp(nextBox.cy - nextBox.h * 0.2, 0.02, 0.98) },
    );
  }

  // Place negative exclusion ring outside `nextBox` so segmenter hugs subject edges tightly
  const padX = Math.max(0.03, nextBox.w * 0.5 + 0.045);
  const padY = Math.max(0.03, nextBox.h * 0.5 + 0.045);
  const negPts = [
    { x: clamp(nextBox.cx - padX, 0.01, 0.99), y: clamp(nextBox.cy, 0.01, 0.99) },
    { x: clamp(nextBox.cx + padX, 0.01, 0.99), y: clamp(nextBox.cy, 0.01, 0.99) },
    { x: clamp(nextBox.cx, 0.01, 0.99), y: clamp(nextBox.cy - padY, 0.01, 0.99) },
    { x: clamp(nextBox.cx, 0.01, 0.99), y: clamp(nextBox.cy + padY, 0.01, 0.99) },
  ];

  return [
    { isPositive: true, points: posPts },
    { isPositive: false, points: negPts },
  ];
}

function warpFallbackMaskCanvas(
  prevCanvas: HTMLCanvasElement,
  prevBox: NormBox,
  nextBox: NormBox,
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = prevCanvas.width;
  out.height = prevCanvas.height;
  const ctx = out.getContext('2d')!;
  const sx = prevBox.w > 0.02 ? clamp(nextBox.w / prevBox.w, 0.5, 2) : 1;
  const sy = prevBox.h > 0.02 ? clamp(nextBox.h / prevBox.h, 0.5, 2) : 1;
  const acx = prevBox.cx * out.width;
  const acy = prevBox.cy * out.height;
  const ncx = nextBox.cx * out.width;
  const ncy = nextBox.cy * out.height;
  ctx.translate(ncx, ncy);
  ctx.scale(sx, sy);
  ctx.translate(-acx, -acy);
  ctx.drawImage(prevCanvas, 0, 0, out.width, out.height);
  return out;
}

/**
 * Full-clip temporal AI subject masking for BOTH humans and arbitrary objects:
 * scans backward and forward from `anchorLocalSec`, tracking motion + shot changes + per-frame
 * re-segmentation so turns, limb motion, and perspective rotation remain masked on every frame.
 */
export async function bakeSubjectMaskTrackForClip(opts: {
  clipId: string;
  sourceAsset: ResolvedMediaAsset;
  clipTimelineStart: number;
  clipSourceStart: number;
  clipSourceEnd: number;
  clipDuration: number;
  clipSpeed?: number;
  speedKeyframes?: import('../types/project').KeyframePoint[];
  aspectRatio: AspectRatio;
  renderWidth: number;
  renderHeight: number;
  anchorLocalSec: number;
  anchorBox: NormBox;
  anchorMaskCanvas: HTMLCanvasElement;
  backend: 'mediapipe' | 'sam';
  sampleFps?: number;
  renderFrameInto: (canvas: HTMLCanvasElement, timelineSec: number) => void;
  signal?: AbortSignal;
  onProgress?: VisionProgressCallback;
}): Promise<{
  bakedCount: number;
  keyframes: import('../types/project').ClipMaskKeyframeSample[];
  samples: MotionTrackSample[];
}> {
  if (typeof document === 'undefined') {
    return { bakedCount: 0, keyframes: [], samples: [] };
  }

  const dur = Math.max(0.25, opts.clipDuration);
  const fps = clamp(opts.sampleFps ?? 10, 4, 15);
  const stepSec = 1 / fps;
  const clampedAnchor = clamp(opts.anchorLocalSec, 0, dur);

  // Cache initial anchor mask at exact bucket
  const anchorTl = opts.clipTimelineStart + clampedAnchor;
  putCachedAutoHumanMask(
    buildAutoHumanMaskKey(opts.clipId, quantizeMaskTimeMs(anchorTl, 15), 0.5, opts.aspectRatio, 'subject'),
    opts.anchorMaskCanvas,
  );

  // For static images without video frames, replicate anchor mask cleanly
  if (opts.sourceAsset.kind === 'image') {
    return {
      bakedCount: 1,
      keyframes: [
        { time: 0, ...opts.anchorBox },
        { time: Number(dur.toFixed(3)), ...opts.anchorBox },
      ],
      samples: [
        { time: 0, ...opts.anchorBox, confidence: 1 },
        { time: Number(dur.toFixed(3)), ...opts.anchorBox, confidence: 1 },
      ],
    };
  }

  // Step 1: Track bidirectional motion trajectory across entire clip (handles cuts + humans + objects!)
  const trackedSamples = await trackClipMotion({
    sourceAsset: opts.sourceAsset,
    clipSourceStart: opts.clipSourceStart,
    clipSourceEnd: opts.clipSourceEnd,
    clipDuration: dur,
    clipSpeed: opts.clipSpeed,
    speedKeyframes: opts.speedKeyframes,
    anchorLocalSec: clampedAnchor,
    initialBox: opts.anchorBox,
    engine: 'hybrid-ai',
    direction: 'full',
    sampleFps: fps,
    signal: opts.signal,
    onProgress: (info) =>
      opts.onProgress?.({
        progress: clamp(info.progress * 0.35, 0.05, 0.35),
        message: info.message,
        activeModel: info.activeModel,
      }),
  });

  // Partition tracked samples into forward & backward temporal chains anchored at `clampedAnchor`
  const forwardChain = trackedSamples
    .filter((s) => s.time > clampedAnchor + 0.01)
    .sort((a, b) => a.time - b.time);
  const backwardChain = trackedSamples
    .filter((s) => s.time < clampedAnchor - 0.01)
    .sort((a, b) => b.time - a.time);

  // Also ensure regular cadence if `stepSec` needs filling
  const workCanvas = document.createElement('canvas');
  workCanvas.width = Math.min(448, opts.renderWidth);
  workCanvas.height = Math.max(
    64,
    Math.round((workCanvas.width * opts.renderHeight) / Math.max(1, opts.renderWidth)),
  );
  const workCtx = workCanvas.getContext('2d', { willReadFrequently: true })!;
  const videoEl = opts.sourceAsset.source as HTMLVideoElement;

  const totalToSegment = forwardChain.length + backwardChain.length;
  let done = 0;
  let bakedCount = 1;
  const maskKeyframes: import('../types/project').ClipMaskKeyframeSample[] = [
    {
      time: Number(clampedAnchor.toFixed(3)),
      cx: opts.anchorBox.cx,
      cy: opts.anchorBox.cy,
      w: opts.anchorBox.w,
      h: opts.anchorBox.h,
    },
  ];

  const propagateChain = async (chain: MotionTrackSample[]) => {
    let prevCanvas = opts.anchorMaskCanvas;
    let prevBox = opts.anchorBox;

    for (const sample of chain) {
      if (opts.signal?.aborted) break;
      done++;
      const timelineSec = opts.clipTimelineStart + sample.time;
      const srcSpan = Math.max(0.1, opts.clipSourceEnd - opts.clipSourceStart);
      const hasRamp = Boolean(opts.speedKeyframes && opts.speedKeyframes.length > 0);
      const rawOffset = hasRamp
        ? integrateSpeedRamp(opts.clipSpeed ?? 1, opts.speedKeyframes, sample.time)
        : sample.time * (opts.clipSpeed ?? 1);
      const srcTime = opts.clipSourceStart + Math.min(srcSpan, Math.max(0, rawOffset));
      await syncVideoAssetToTime(videoEl, srcTime, true);

      workCtx.clearRect(0, 0, workCanvas.width, workCanvas.height);
      opts.renderFrameInto(workCanvas, timelineSec);

      const pCtx = prevCanvas.getContext('2d', { willReadFrequently: true })!;
      const prevRgba = pCtx.getImageData(0, 0, prevCanvas.width, prevCanvas.height).data;
      const predictedBox: NormBox = {
        cx: sample.cx,
        cy: sample.cy,
        w: sample.w,
        h: sample.h,
      };
      const followStrokes = buildFollowPromptStrokesFromAlpha(
        prevRgba,
        prevCanvas.width,
        prevCanvas.height,
        prevBox,
        predictedBox,
      );

      let frameMaskCanvas: HTMLCanvasElement;
      let frameBox: NormBox;
      try {
        const res = await segmentSpecificSubjectFromPrompts(
          workCanvas,
          workCanvas.width,
          workCanvas.height,
          followStrokes,
          {
            clipId: opts.clipId,
            cacheTimeKey: timelineSec,
            backend: opts.backend,
          },
        );
        const prevArea = Math.max(0.004, prevBox.w * prevBox.h);
        const newArea = Math.max(0.001, res.anchor.w * res.anchor.h);
        const areaRatio = newArea / prevArea;

        // Protect against catastrophic mask explosion/collapse on rapid motion blur frames
        if (!sample.isCut && (areaRatio > 2.8 || areaRatio < 0.2)) {
          frameMaskCanvas = warpFallbackMaskCanvas(prevCanvas, prevBox, predictedBox);
          frameBox = predictedBox;
        } else {
          frameMaskCanvas = res.maskCanvas;
          frameBox = {
            cx: res.anchor.cx * 0.75 + predictedBox.cx * 0.25,
            cy: res.anchor.cy * 0.75 + predictedBox.cy * 0.25,
            w: res.anchor.w * 0.8 + predictedBox.w * 0.2,
            h: res.anchor.h * 0.8 + predictedBox.h * 0.2,
          };
        }
      } catch {
        frameMaskCanvas = warpFallbackMaskCanvas(prevCanvas, prevBox, predictedBox);
        frameBox = predictedBox;
      }

      const bucket = quantizeMaskTimeMs(timelineSec, 15);
      putCachedAutoHumanMask(
        buildAutoHumanMaskKey(opts.clipId, bucket, 0.5, opts.aspectRatio, 'subject'),
        frameMaskCanvas,
      );
      bakedCount++;
      prevCanvas = frameMaskCanvas;
      prevBox = frameBox;

      maskKeyframes.push({
        time: Number(sample.time.toFixed(3)),
        cx: Number(frameBox.cx.toFixed(4)),
        cy: Number(frameBox.cy.toFixed(4)),
        w: Number(frameBox.w.toFixed(4)),
        h: Number(frameBox.h.toFixed(4)),
      });

      if (done % 3 === 0 || done === totalToSegment) {
        notifyMaskCacheReady();
        opts.onProgress?.({
          progress: clamp(0.35 + (done / Math.max(1, totalToSegment)) * 0.64, 0.35, 0.99),
          message: `Following subject silhouette (${done}/${totalToSegment})…`,
          activeModel: opts.backend === 'sam' ? 'SlimSAM' : 'MagicTouch',
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  };

  await propagateChain(forwardChain);
  await propagateChain(backwardChain);

  maskKeyframes.sort((a, b) => a.time - b.time);
  notifyMaskCacheReady();
  opts.onProgress?.({
    progress: 1,
    message: `Subject mask scanned & following across ${bakedCount} frames.`,
    activeModel: opts.backend === 'sam' ? 'SlimSAM' : 'MagicTouch',
  });

  // Unused stepSec silence check: trackedSamples already honors stepSec
  void stepSec;
  return {
    bakedCount,
    keyframes: maskKeyframes,
    samples: trackedSamples,
  };
}

/**
 * Pre-bakes Auto-Human masks across the duration of a video clip at `sampleFps` so playback and scrubbing stay smooth.
 */
export async function bakeAutoHumanMasksForClip(opts: {
  clipId: string;
  sourceAsset: ResolvedMediaAsset;
  clipTimelineStart: number;
  clipSourceStart: number;
  clipSourceEnd: number;
  clipDuration: number;
  clipSpeed?: number;
  speedKeyframes?: import('../types/project').KeyframePoint[];
  aspectRatio: AspectRatio;
  renderWidth: number;
  renderHeight: number;
  renderFrameInto: (canvas: HTMLCanvasElement, timelineSec: number) => void;
  threshold?: number;
  sampleFps?: number;
  signal?: AbortSignal;
  onProgress?: VisionProgressCallback;
}): Promise<number> {
  if (typeof document === 'undefined') return 0;
  const fps = clamp(opts.sampleFps ?? 10, 4, 24);
  const step = 1 / fps;
  const workCanvas = document.createElement('canvas');
  workCanvas.width = Math.min(512, opts.renderWidth);
  workCanvas.height = Math.max(64, Math.round((workCanvas.width * opts.renderHeight) / Math.max(1, opts.renderWidth)));

  const totalSteps = Math.max(1, Math.ceil(opts.clipDuration * fps));
  let baked = 0;

  for (let i = 0; i <= totalSteps; i++) {
    if (opts.signal?.aborted) break;
    const localSec = Math.min(opts.clipDuration, i * step);
    const timelineSec = opts.clipTimelineStart + localSec;

    if (opts.sourceAsset.kind === 'video') {
      const srcSpan = Math.max(0.1, opts.clipSourceEnd - opts.clipSourceStart);
      const hasRamp = Boolean(opts.speedKeyframes && opts.speedKeyframes.length > 0);
      const rawOffset = hasRamp
        ? integrateSpeedRamp(opts.clipSpeed ?? 1, opts.speedKeyframes, localSec)
        : localSec * (opts.clipSpeed ?? 1);
      const srcTime = opts.clipSourceStart + Math.min(srcSpan, Math.max(0, rawOffset));
      await syncVideoAssetToTime(opts.sourceAsset.source as HTMLVideoElement, srcTime, true);
    }

    opts.renderFrameInto(workCanvas, timelineSec);
    const bucket = quantizeMaskTimeMs(timelineSec, 15);
    const key = buildAutoHumanMaskKey(opts.clipId, bucket, opts.threshold ?? 0.5, opts.aspectRatio);
    if (!getCachedAutoHumanMask(key)) {
      const maskCanvas = await computeAutoHumanMaskFromCanvas(
        workCanvas,
        opts.threshold ?? 0.5,
        opts.onProgress,
      );
      if (maskCanvas) {
        putCachedAutoHumanMask(key, maskCanvas);
        baked++;
      }
    }
    opts.onProgress?.({
      progress: clamp((i + 1) / (totalSteps + 1), 0.05, 0.99),
      message: `Baking AI human masks (${i + 1}/${totalSteps + 1})…`,
      activeModel: 'SelfieSegmenter',
    });
  }
  notifyMaskCacheReady();
  opts.onProgress?.({ progress: 1, message: `Baked ${baked} AI human masks.`, activeModel: 'SelfieSegmenter' });
  return baked;
}
