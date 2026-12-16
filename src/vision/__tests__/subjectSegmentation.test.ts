import { describe, expect, it, vi } from 'vitest';
import {
  refineSubjectAlphaMatte,
  segmentStrokeFallbackMask,
} from '../aiVisionEngine';

describe('AI Subject Brush & Fallback Segmentation', () => {
  it('segments multi-part subject solidly (255 alpha) without background rectangle leakage', () => {
    const w = 160;
    const h = 90;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Fill teal church stage background
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = 22;
        rgba[i + 1] = 88;
        rgba[i + 2] = 108;
        rgba[i + 3] = 255;
      }
    }

    // Subject silhouette in center (x: 56..96, y: 18..86): warm skin head + white shirt + brown jacket
    for (let y = 18; y < 86; y++) {
      for (let x = 56; x < 96; x++) {
        const i = (y * w + x) * 4;
        if (y < 36 && x >= 66 && x <= 86) {
          // Face / head
          rgba[i] = 175;
          rgba[i + 1] = 120;
          rgba[i + 2] = 92;
        } else if (y >= 36 && x >= 70 && x <= 82) {
          // White shirt center
          rgba[i] = 235;
          rgba[i + 1] = 235;
          rgba[i + 2] = 240;
        } else if (y >= 36) {
          // Brown jacket
          rgba[i] = 115;
          rgba[i + 1] = 82;
          rgba[i + 2] = 48;
        }
      }
    }

    // Disconnected panel on far right with IDENTICAL brown color (x: 136..158, y: 0..90)
    // Must stay 0 alpha because it is disconnected from user's positive brush stroke!
    for (let y = 0; y < h; y++) {
      for (let x = 136; x < 158; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = 115;
        rgba[i + 1] = 82;
        rgba[i + 2] = 48;
      }
    }

    const alpha = segmentStrokeFallbackMask(rgba, w, h, [
      { x: 76 / w, y: 26 / h, label: 1 }, // face
      { x: 76 / w, y: 52 / h, label: 1 }, // white shirt
      { x: 64 / w, y: 60 / h, label: 1 }, // brown jacket
      { x: 30 / w, y: 45 / h, label: 0 }, // exclude teal backdrop
    ]);

    // Subject interior must be solidly 255 opaque (zero ghosted semi-transparency wash!)
    expect(alpha[60 * w + 64]).toBe(255);
    expect(alpha[52 * w + 76]).toBe(255);
    expect(alpha[26 * w + 76]).toBe(255);

    // Stage background & disconnected far-right same-colored panel must stay 0
    expect(alpha[45 * w + 30]).toBe(0);
    expect(alpha[45 * w + 145]).toBe(0);
  });

  it('prunes disconnected stray blobs and punches negative exclude brush circles cleanly', () => {
    const w = 100;
    const h = 60;
    const alpha = new Uint8Array(w * h);

    // Main subject blob (x: 35..65, y: 15..50)
    for (let y = 15; y < 50; y++) {
      for (let x = 35; x < 65; x++) {
        alpha[y * w + x] = 255;
      }
    }
    // Stray disconnected wall blob on far right (x: 82..98, y: 5..55)
    for (let y = 5; y < 55; y++) {
      for (let x = 82; x < 98; x++) {
        alpha[y * w + x] = 210;
      }
    }

    refineSubjectAlphaMatte(
      alpha,
      w,
      h,
      [{ x: 0.5, y: 0.5, label: 1 }],
      [{ x: 0.62, y: 0.5, label: 0 }],
    );

    expect(alpha[30 * w + 48]).toBe(255); // core kept solid
    expect(alpha[30 * w + 62]).toBe(0); // negative brush excluded
    expect(alpha[30 * w + 90]).toBe(0); // disconnected right blob removed
  });

  it('calls InteractiveSegmenter with numeric BrushMode fallback when runtime BrushMode is undefined', async () => {
    const segmentSpy = vi.fn((_strokes: Array<{ brushMode: number }>) => {
      const mw = 32;
      const mh = 18;
      const maskFloats = new Float32Array(mw * mh);
      for (let y = 3; y < 15; y++) {
        for (let x = 8; x < 24; x++) {
          maskFloats[y * mw + x] = 0.92;
        }
      }
      return {
        width: mw,
        height: mh,
        hasFloat32Array: () => true,
        getAsFloat32Array: () => maskFloats,
        getAsUint8Array: () => new Uint8Array(0),
        close: vi.fn(),
      };
    });
    const setImageSpy = vi.fn();

    vi.doMock('@mediapipe/tasks-vision', () => ({
      // Simulate real tasks-vision v1.2.3 runtime where BrushMode is missing from JS exports!
      BrushMode: undefined,
      FilesetResolver: {
        forVisionTasks: vi.fn(async () => ({})),
      },
      InteractiveSegmenter: {
        createFromOptions: vi.fn(async () => ({
          setImage: setImageSpy,
          segment: segmentSpy,
        })),
      },
    }));

    vi.resetModules();
    const freshMod = await import('../aiVisionEngine');

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = 64;
    srcCanvas.height = 36;
    const origGetCtx = srcCanvas.getContext.bind(srcCanvas);
    const fakeData = new Uint8ClampedArray(64 * 36 * 4);
    const fakeCtx = {
      drawImage: vi.fn(),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      }),
      createImageData: (w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      }),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    void origGetCtx;
    void fakeData;
    const createOrig = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = createOrig(tag);
      if (tag === 'canvas') {
        vi.spyOn(el as HTMLCanvasElement, 'getContext').mockReturnValue(fakeCtx);
        vi.spyOn(el as HTMLCanvasElement, 'toDataURL').mockReturnValue('data:image/png;base64,');
      }
      return el;
    });

    try {
      const res = await freshMod.segmentSpecificSubjectFromPrompts(
        srcCanvas,
        64,
        36,
        [
          { isPositive: true, points: [{ x: 0.5, y: 0.5 }] },
          { isPositive: false, points: [{ x: 0.1, y: 0.1 }] },
        ],
        { clipId: 'c1', backend: 'mediapipe' },
      );

      expect(setImageSpy).toHaveBeenCalledTimes(1);
      expect(segmentSpy).toHaveBeenCalledTimes(1);
      const passedStrokes = segmentSpy.mock.calls[0][0] as Array<{ brushMode: number }>;
      expect(passedStrokes[0].brushMode).toBe(1); // POSITIVE
      expect(passedStrokes[1].brushMode).toBe(2); // NEGATIVE
      expect(res.usedEngine).toBe('mediapipe');
    } finally {
      createSpy.mockRestore();
      vi.doUnmock('@mediapipe/tasks-vision');
    }
  });
});
