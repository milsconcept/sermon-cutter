import type {
  CaptionAnimationStyle,
  CaptionPathConfig,
  CaptionPathPoint,
  CaptionPerspectiveConfig,
  CaptionPerspectivePreset,
  CaptionSavedStackPreset,
  CaptionStackLayout,
  CaptionStackLine,
  CaptionStackLineStyle,
  CaptionStackPresetId,
  CaptionWordItem,
  Clip,
} from '../types/project';

const FAV_ANIMATIONS_KEY = 'cs_fav_animations';
const STACK_PRESETS_STORAGE_KEY = 'caption_stack_custom_presets';

export const DEFAULT_FAVORITE_ANIMATIONS: CaptionAnimationStyle[] = [
  'bounce',
  'fade_bottom_right',
  'hormozi',
];

export function loadFavoriteAnimations(): CaptionAnimationStyle[] {
  if (typeof localStorage === 'undefined') return [...DEFAULT_FAVORITE_ANIMATIONS];
  try {
    const raw = localStorage.getItem(FAV_ANIMATIONS_KEY);
    if (!raw) return [...DEFAULT_FAVORITE_ANIMATIONS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...DEFAULT_FAVORITE_ANIMATIONS];
  } catch {
    return [...DEFAULT_FAVORITE_ANIMATIONS];
  }
}

export function saveFavoriteAnimations(list: CaptionAnimationStyle[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FAV_ANIMATIONS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSavedStackPresets(): CaptionSavedStackPreset[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STACK_PRESETS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomStackPreset(
  name: string,
  layout: CaptionStackLayout,
): CaptionSavedStackPreset[] {
  const existing = loadSavedStackPresets();
  const totalWords = layout.wordsTotal || layout.stacks.reduce((s, st) => s + st.wordIndices.length, 0) || 1;
  const preset: CaptionSavedStackPreset = {
    id: `preset_${Date.now()}`,
    name: name.trim(),
    lineGap: layout.lineGap ?? 10,
    textAlign: layout.textAlign ?? 'center',
    globalBg: layout.globalBg ? JSON.parse(JSON.stringify(layout.globalBg)) : null,
    stacks: layout.stacks.map((s) => ({
      label: s.label || 'Line',
      zIndex: s.zIndex || 1,
      ratio: s.wordIndices.length / totalWords,
      style: { ...s.style },
    })),
  };
  const next = [...existing, preset];
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STACK_PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function deleteSavedStackPreset(presetId: string): CaptionSavedStackPreset[] {
  const next = loadSavedStackPresets().filter((p) => p.id !== presetId);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STACK_PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

const DEFAULT_STACK_LINE_STYLE: CaptionStackLineStyle = {
  fontFamily: 'inherit',
  fontSize: 'inherit',
  fontWeight: 'inherit',
  textTransform: 'inherit',
  letterSpacing: 'inherit',
  textColor: 'inherit',
  highlightColor: 'inherit',
  strokeColor: 'inherit',
  strokeWidth: 'inherit',
  shadowColor: 'inherit',
  shadowBlur: 'inherit',
  shadowOffsetY: 'inherit',
  shadowOpacity: 'inherit',
  bgStyle: 'inherit',
  bgColor: 'inherit',
  bgOpacity: 'inherit',
  bgPadding: 'inherit',
  bgRadius: 'inherit',
  animation: 'inherit',
  animScope: 'inherit',
  blendMode: 'inherit',
  pathShape: 'inherit',
  pathCurvature: 'inherit',
  perspPreset: 'inherit',
  perspRotateX: 'inherit',
  perspRotateY: 'inherit',
};

export function splitWordsForPreset(
  wordCount: number,
  presetName: CaptionStackPresetId,
): number[][] {
  const count = Math.max(1, wordCount);
  const indices = Array.from({ length: count }, (_, i) => i);

  if (presetName === '1line') {
    return [indices];
  }
  if (presetName === '2stack') {
    const mid = Math.max(1, Math.ceil(count / 2));
    return [indices.slice(0, mid), indices.slice(mid)];
  }
  if (presetName === '3stack') {
    if (count <= 2) {
      return [[0], count > 1 ? [1] : [], []];
    }
    const n1 = Math.max(1, Math.floor(count / 3));
    const n2 = Math.max(n1 + 1, Math.floor((count * 2) / 3));
    return [indices.slice(0, n1), indices.slice(n1, n2), indices.slice(n2)];
  }
  if (presetName === 'middle_hero') {
    if (count === 1) return [[], [0], []];
    if (count === 2) return [[], [0], [1]];
    if (count === 3) return [[0], [1], [2]];
    const topEnd = Math.max(1, Math.floor(count * 0.25));
    const midEnd = Math.min(count - 1, Math.max(topEnd + 1, Math.ceil(count * 0.75)));
    return [indices.slice(0, topEnd), indices.slice(topEnd, midEnd), indices.slice(midEnd)];
  }
  if (presetName === 'headline_punch') {
    if (count <= 2) return [[0], count > 1 ? [1] : []];
    const punchCount = Math.max(1, Math.min(2, Math.floor(count / 2)));
    return [indices.slice(0, punchCount), indices.slice(punchCount)];
  }
  return [indices];
}

export function createStackLayoutFromPreset(
  words: Array<CaptionWordItem | { word?: string; text?: string }>,
  presetName: CaptionStackPresetId,
  customPreset?: CaptionSavedStackPreset | null,
): CaptionStackLayout {
  const count = words.length;
  let resolvedCustom = customPreset ?? null;
  if (!resolvedCustom && presetName && presetName.startsWith('preset_')) {
    resolvedCustom = loadSavedStackPresets().find((p) => p.id === presetName) ?? null;
  }

  if (resolvedCustom) {
    let assigned = 0;
    const stacks: CaptionStackLine[] = resolvedCustom.stacks.map((sConfig, sIdx) => {
      const isLast = sIdx === resolvedCustom!.stacks.length - 1;
      const stackWordCount = isLast
        ? count - assigned
        : Math.max(1, Math.round(count * (sConfig.ratio || 1 / resolvedCustom!.stacks.length)));
      const wordIndices: number[] = [];
      for (let i = 0; i < stackWordCount && assigned < count; i++) {
        wordIndices.push(assigned++);
      }
      return {
        id: `stack_${Date.now()}_${sIdx}`,
        label: sConfig.label || `Line ${sIdx + 1}`,
        zIndex: sConfig.zIndex || 1,
        wordIndices,
        style: { ...DEFAULT_STACK_LINE_STYLE, ...sConfig.style },
      };
    });
    return {
      preset: resolvedCustom.id || presetName,
      lineGap: resolvedCustom.lineGap ?? 10,
      textAlign: resolvedCustom.textAlign ?? 'center',
      globalBg: resolvedCustom.globalBg
        ? JSON.parse(JSON.stringify(resolvedCustom.globalBg))
        : { style: 'inherit', color: '#000000', opacity: 80, padding: 16, radius: 12 },
      stacks,
      wordsTotal: count,
    };
  }

  const partitions = splitWordsForPreset(count, presetName);
  let stacks: CaptionStackLine[] = [];

  if (presetName === '1line') {
    stacks = [
      {
        id: 'stack_1',
        label: 'Main Line',
        zIndex: 1,
        wordIndices: partitions[0] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE },
      },
    ];
  } else if (presetName === '2stack') {
    stacks = [
      {
        id: 'stack_1',
        label: 'Top Stack',
        zIndex: 1,
        wordIndices: partitions[0] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, textColor: '#FFFFFF' },
      },
      {
        id: 'stack_2',
        label: 'Bottom Stack',
        zIndex: 1,
        wordIndices: partitions[1] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, textColor: '#FACC15' },
      },
    ];
  } else if (presetName === '3stack') {
    stacks = [
      {
        id: 'stack_1',
        label: 'Top Stack',
        zIndex: 1,
        wordIndices: partitions[0] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, textColor: '#FFFFFF' },
      },
      {
        id: 'stack_2',
        label: 'Middle Stack',
        zIndex: 1,
        wordIndices: partitions[1] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, textColor: '#FACC15' },
      },
      {
        id: 'stack_3',
        label: 'Bottom Stack',
        zIndex: 1,
        wordIndices: partitions[2] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, textColor: '#38BDF8' },
      },
    ];
  } else if (presetName === 'middle_hero') {
    stacks = [
      {
        id: 'stack_1',
        label: 'Top Context',
        zIndex: 1,
        wordIndices: partitions[0] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, fontSize: 32, fontWeight: 700, textColor: '#94A3B8' },
      },
      {
        id: 'stack_2',
        label: 'Hero Center Word',
        zIndex: 5,
        wordIndices: partitions[1] ?? [],
        style: {
          ...DEFAULT_STACK_LINE_STYLE,
          fontSize: 64,
          fontWeight: 900,
          textColor: '#EC4899',
          strokeColor: '#831843',
          strokeWidth: 10,
          shadowColor: '#EC4899',
          shadowBlur: 20,
          animation: 'giant_pop',
        },
      },
      {
        id: 'stack_3',
        label: 'Bottom Accent',
        zIndex: 1,
        wordIndices: partitions[2] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, fontSize: 34, fontWeight: 700, textColor: '#FFFFFF' },
      },
    ];
  } else if (presetName === 'headline_punch') {
    stacks = [
      {
        id: 'stack_1',
        label: 'Main Punch Headline',
        zIndex: 3,
        wordIndices: partitions[0] ?? [],
        style: {
          ...DEFAULT_STACK_LINE_STYLE,
          fontSize: 58,
          fontWeight: 900,
          textColor: '#22C55E',
          strokeColor: '#052E16',
          strokeWidth: 8,
          shadowColor: '#22C55E',
          shadowBlur: 16,
          animation: 'hormozi',
        },
      },
      {
        id: 'stack_2',
        label: 'Subtitle Details',
        zIndex: 1,
        wordIndices: partitions[1] ?? [],
        style: { ...DEFAULT_STACK_LINE_STYLE, fontSize: 38, fontWeight: 700, textColor: '#FFFFFF' },
      },
    ];
  }

  return {
    preset: presetName,
    lineGap: 10,
    textAlign: 'center',
    globalBg: { style: 'inherit', color: '#000000', opacity: 80, padding: 16, radius: 12 },
    stacks,
    wordsTotal: count,
  };
}

export function apply3DPresetConfig(preset: CaptionPerspectivePreset): CaptionPerspectiveConfig {
  switch (preset) {
    case 'star_wars':
      return { preset, rotateX: 55, rotateY: 0, rotateZ: 0, depth: 500, zDist: 0, vpY: -100 };
    case 'billboard_left':
      return { preset, rotateX: 0, rotateY: 45, rotateZ: 0, depth: 700, zDist: 0, vpY: 0 };
    case 'billboard_right':
      return { preset, rotateX: 0, rotateY: -45, rotateZ: 0, depth: 700, zDist: 0, vpY: 0 };
    case 'ground_floor':
      return { preset, rotateX: 65, rotateY: 0, rotateZ: 0, depth: 600, zDist: 0, vpY: 150 };
    case 'ceiling_tilt':
      return { preset, rotateX: -50, rotateY: 0, rotateZ: 0, depth: 650, zDist: 0, vpY: -100 };
    case 'isometric_left':
      return { preset, rotateX: 30, rotateY: -35, rotateZ: 15, depth: 1200, zDist: 0, vpY: 0 };
    case 'isometric_right':
      return { preset, rotateX: 30, rotateY: 35, rotateZ: -15, depth: 1200, zDist: 0, vpY: 0 };
    case 'hero_3d_pop':
      return { preset, rotateX: 15, rotateY: -15, rotateZ: -5, depth: 400, zDist: -80, vpY: 0 };
    default:
      return { preset: 'none', rotateX: 0, rotateY: 0, rotateZ: 0, depth: 800, zDist: 0, vpY: 0 };
  }
}

export function projectPoint3D(
  x: number,
  y: number,
  z: number,
  centerX: number,
  centerY: number,
  perspConfig?: Partial<CaptionPerspectiveConfig> | null,
): { projectedX: number; projectedY: number; scale3D: number; zTransformed: number } {
  if (
    !perspConfig ||
    (perspConfig.preset === 'none' &&
      !perspConfig.rotateX &&
      !perspConfig.rotateY &&
      !perspConfig.rotateZ &&
      !perspConfig.zDist)
  ) {
    return { projectedX: x, projectedY: y, scale3D: 1, zTransformed: z };
  }

  const radX = ((perspConfig.rotateX ?? 0) * Math.PI) / 180;
  const radY = ((perspConfig.rotateY ?? 0) * Math.PI) / 180;
  const radZ = ((perspConfig.rotateZ ?? 0) * Math.PI) / 180;
  const depth = perspConfig.depth ?? 800;
  const zDist = perspConfig.zDist ?? 0;
  const vpY = perspConfig.vpY ?? 0;

  const x0 = x - centerX;
  const y0 = y - (centerY + vpY);
  const z0 = z;

  const x1 = x0;
  const y1 = y0 * Math.cos(radX) + z0 * Math.sin(radX);
  const z1 = -y0 * Math.sin(radX) + z0 * Math.cos(radX);

  const x2 = x1 * Math.cos(radY) - z1 * Math.sin(radY);
  const y2 = y1;
  const z2 = x1 * Math.sin(radY) + z1 * Math.cos(radY);

  const x3 = x2 * Math.cos(radZ) - y2 * Math.sin(radZ);
  const y3 = x2 * Math.sin(radZ) + y2 * Math.cos(radZ);
  const z3 = z2 + zDist;

  const f = Math.max(100, depth);
  const divisor = f + z3;
  const scale3D = divisor > 10 ? f / divisor : 0.1;

  return {
    projectedX: centerX + x3 * scale3D,
    projectedY: centerY + vpY + y3 * scale3D,
    scale3D: Math.max(0.1, Math.min(3.5, scale3D)),
    zTransformed: z3,
  };
}

export interface EvaluatedPathWord<T extends { width: number }> {
  item: T;
  wordCenterX: number;
  wordCenterY: number;
  pathAngle: number;
}

export function evaluatePathLayout<T extends { width: number }>(
  wordList: T[],
  pathConfig: Partial<CaptionPathConfig> | null | undefined,
  centerX: number,
  centerY: number,
  totalWidth: number,
  spaceWidth = 10,
): Array<EvaluatedPathWord<T>> {
  const shape = pathConfig?.shape ?? 'none';
  const curvature = pathConfig?.curvature ?? 40;
  const radius = pathConfig?.radius ?? 350;
  const globalAngleDeg = pathConfig?.angle ?? 0;
  const globalAngleRad = (globalAngleDeg * Math.PI) / 180;
  const customPoints = pathConfig?.customPoints ?? null;
  const autoOrient = pathConfig?.autoOrient !== false;

  if (wordList.length === 0) return [];

  let runningX = 0;
  const wordPositions = wordList.map((w) => {
    const wordMid = runningX + w.width / 2;
    runningX += w.width + spaceWidth;
    return {
      wordMid,
      t: totalWidth > 0 ? wordMid / totalWidth : 0.5,
    };
  });

  const startX = centerX - totalWidth / 2;
  const rotateAroundCenter = (wx: number, wy: number) => {
    if (globalAngleRad === 0) return { x: wx, y: wy };
    const dx = wx - centerX;
    const dy = wy - centerY;
    return {
      x: centerX + dx * Math.cos(globalAngleRad) - dy * Math.sin(globalAngleRad),
      y: centerY + dx * Math.sin(globalAngleRad) + dy * Math.cos(globalAngleRad),
    };
  };

  if (shape === 'none') {
    return wordList.map((item, idx) => {
      const pos = rotateAroundCenter(startX + wordPositions[idx].wordMid, centerY);
      return { item, wordCenterX: pos.x, wordCenterY: pos.y, pathAngle: globalAngleRad };
    });
  }

  if (shape === 'arc_up' || shape === 'arc_down') {
    const sign = shape === 'arc_up' ? -1 : 1;
    const peakH = (curvature / 100) * 130 * Math.max(0.6, Math.min(2.2, totalWidth / 450));
    return wordList.map((item, idx) => {
      const normT = wordPositions[idx].t - 0.5;
      const wx = startX + wordPositions[idx].wordMid;
      const wy = centerY + sign * peakH * (1 - 4 * normT * normT);
      const slope = totalWidth > 0 ? (-sign * 8 * peakH * normT) / totalWidth : 0;
      const pos = rotateAroundCenter(wx, wy);
      return {
        item,
        wordCenterX: pos.x,
        wordCenterY: pos.y,
        pathAngle: (autoOrient ? Math.atan(slope) : 0) + globalAngleRad,
      };
    });
  }

  if (shape === 'wave_s' || shape === 'wave_double') {
    const cycles = shape === 'wave_double' ? 4 : 2;
    const amp = (curvature / 100) * (shape === 'wave_double' ? 55 : 65);
    return wordList.map((item, idx) => {
      const t = wordPositions[idx].t;
      const wx = startX + wordPositions[idx].wordMid;
      const wy = centerY + amp * Math.sin(cycles * Math.PI * t);
      const dy = amp * cycles * Math.PI * Math.cos(cycles * Math.PI * t);
      const slope = totalWidth > 0 ? dy / totalWidth : 0;
      const pos = rotateAroundCenter(wx, wy);
      return {
        item,
        wordCenterX: pos.x,
        wordCenterY: pos.y,
        pathAngle: (autoOrient ? Math.atan(slope) : 0) + globalAngleRad,
      };
    });
  }

  if (shape === 'circle_ring') {
    const R = Math.max(90, radius);
    const angleSpan = Math.min(2 * Math.PI * 0.95, Math.max(Math.PI * 0.4, totalWidth / R));
    const baseAngle = -Math.PI / 2 + globalAngleRad;
    return wordList.map((item, idx) => {
      const phi = baseAngle + (wordPositions[idx].t - 0.5) * angleSpan;
      return {
        item,
        wordCenterX: centerX + R * Math.cos(phi),
        wordCenterY: centerY + R * Math.sin(phi),
        pathAngle: autoOrient ? phi + Math.PI / 2 : globalAngleRad,
      };
    });
  }

  if (shape === 'spiral') {
    const baseR = Math.max(120, radius);
    const turns = 1.6;
    return wordList.map((item, idx) => {
      const t = wordPositions[idx].t;
      const curR = baseR * (1 - 0.65 * t);
      const phi = globalAngleRad + t * turns * 2 * Math.PI;
      return {
        item,
        wordCenterX: centerX + curR * Math.cos(phi),
        wordCenterY: centerY + curR * Math.sin(phi),
        pathAngle: autoOrient ? phi + Math.PI / 2 - 0.25 : globalAngleRad,
      };
    });
  }

  if (shape === 'diagonal_slant') {
    const slantAngle = ((curvature !== 0 ? curvature * 0.5 : 20) * Math.PI) / 180 + globalAngleRad;
    return wordList.map((item, idx) => {
      const dist = (wordPositions[idx].t - 0.5) * totalWidth;
      return {
        item,
        wordCenterX: centerX + dist * Math.cos(slantAngle),
        wordCenterY: centerY + dist * Math.sin(slantAngle),
        pathAngle: slantAngle,
      };
    });
  }

  if (shape === 'arch_bridge') {
    const archH = (curvature / 100) * 115 * Math.max(0.6, Math.min(2.2, totalWidth / 450));
    return wordList.map((item, idx) => {
      const t = wordPositions[idx].t;
      const wx = startX + wordPositions[idx].wordMid;
      const wy = centerY - archH * Math.sin(Math.PI * t);
      const dy = -archH * Math.PI * Math.cos(Math.PI * t);
      const slope = totalWidth > 0 ? dy / totalWidth : 0;
      const pos = rotateAroundCenter(wx, wy);
      return {
        item,
        wordCenterX: pos.x,
        wordCenterY: pos.y,
        pathAngle: (autoOrient ? Math.atan(slope) : 0) + globalAngleRad,
      };
    });
  }

  if (shape === 'v_zigzag') {
    const peakH = (curvature / 100) * 90;
    return wordList.map((item, idx) => {
      const t = wordPositions[idx].t;
      const wx = startX + wordPositions[idx].wordMid;
      const normDist = 1 - 2 * Math.abs(t - 0.5);
      const wy = centerY + peakH * (1 - normDist);
      const slope = t < 0.5 ? (-peakH * 2) / Math.max(1, totalWidth) : (peakH * 2) / Math.max(1, totalWidth);
      const pos = rotateAroundCenter(wx, wy);
      return {
        item,
        wordCenterX: pos.x,
        wordCenterY: pos.y,
        pathAngle: (autoOrient ? Math.atan(slope) : 0) + globalAngleRad,
      };
    });
  }

  if (shape === 'custom_drawn' && Array.isArray(customPoints) && customPoints.length >= 2) {
    const pts = customPoints;
    const distances = [0];
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      distances.push(totalLen);
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    pts.forEach((p) => {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    });
    const drawnW = Math.max(1, maxX - minX);
    const drawnMidX = (minX + maxX) / 2;
    const drawnMidY = (minY + maxY) / 2;
    const scale = totalWidth > 0 ? Math.max(0.4, totalWidth / drawnW) : 1;

    return wordList.map((item, idx) => {
      const targetDist = wordPositions[idx].t * totalLen;
      let segIdx = 0;
      for (let i = 0; i < distances.length - 1; i++) {
        if (targetDist >= distances[i] && targetDist <= distances[i + 1]) {
          segIdx = i;
          break;
        }
      }
      const p0 = pts[segIdx];
      const p1 = pts[segIdx + 1] ?? p0;
      const segLen = Math.max(0.0001, distances[segIdx + 1] - distances[segIdx]);
      const segT = Math.min(1, Math.max(0, (targetDist - distances[segIdx]) / segLen));
      const rawX = p0.x + (p1.x - p0.x) * segT;
      const rawY = p0.y + (p1.y - p0.y) * segT;

      const prevPt = pts[Math.max(0, segIdx - 1)];
      const nextPt = pts[Math.min(pts.length - 1, segIdx + 2)];
      const tangentDx = nextPt.x - prevPt.x || p1.x - p0.x || 1;
      const tangentDy = nextPt.y - prevPt.y || p1.y - p0.y || 0;
      const pathAngle = (autoOrient ? Math.atan2(tangentDy, tangentDx) : 0) + globalAngleRad;
      const pos = rotateAroundCenter(
        centerX + (rawX - drawnMidX) * scale,
        centerY + (rawY - drawnMidY) * scale,
      );
      return { item, wordCenterX: pos.x, wordCenterY: pos.y, pathAngle };
    });
  }

  return wordList.map((item, idx) => {
    const pos = rotateAroundCenter(startX + wordPositions[idx].wordMid, centerY);
    return { item, wordCenterX: pos.x, wordCenterY: pos.y, pathAngle: globalAngleRad };
  });
}

export function generateStarterPathPoints(
  shapeType: 'arc' | 'wave' | 'circle' | 'heart' | 'spiral' | 'zigzag',
  cw = 760,
  ch = 340,
): CaptionPathPoint[] {
  const cx = cw / 2;
  const cy = ch / 2;
  const pts: CaptionPathPoint[] = [];

  if (shapeType === 'arc') {
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      pts.push({ x: 80 + t * (cw - 160), y: cy + 60 - 130 * Math.sin(Math.PI * t) });
    }
  } else if (shapeType === 'wave') {
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      pts.push({ x: 70 + t * (cw - 140), y: cy + 70 * Math.sin(2 * Math.PI * t) });
    }
  } else if (shapeType === 'circle') {
    for (let i = 0; i <= 40; i++) {
      const phi = -Math.PI / 2 + (i / 40) * (Math.PI * 2 * 0.95);
      pts.push({ x: cx + 110 * Math.cos(phi), y: cy + 110 * Math.sin(phi) });
    }
  } else if (shapeType === 'heart') {
    for (let i = 0; i <= 50; i++) {
      const t = (i / 50) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(t), 3);
      const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
      pts.push({ x: cx + hx * 7.5, y: cy + 10 + hy * 7.5 });
    }
  } else if (shapeType === 'spiral') {
    for (let i = 0; i <= 50; i++) {
      const t = i / 50;
      const r = 140 * (1 - 0.7 * t);
      const phi = t * Math.PI * 3.2;
      pts.push({ x: cx + r * Math.cos(phi), y: cy + r * Math.sin(phi) });
    }
  } else if (shapeType === 'zigzag') {
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      pts.push({ x: 80 + t * (cw - 160), y: cy + (i % 2 === 0 ? -70 : 70) });
    }
  }

  return pts;
}

export function smoothPointsArray(pts: CaptionPathPoint[]): CaptionPathPoint[] {
  if (pts.length <= 2) return pts;
  const smoothed: CaptionPathPoint[] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    smoothed.push({ x: 0.75 * p0.x + 0.25 * p1.x, y: 0.75 * p0.y + 0.25 * p1.y });
    smoothed.push({ x: 0.25 * p0.x + 0.75 * p1.x, y: 0.25 * p0.y + 0.75 * p1.y });
  }
  smoothed.push(pts[pts.length - 1]);
  return smoothed;
}

export function formatSRTTimecode(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const millis = Math.floor((safe % 1) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function sortedCaptionClips(clips: Clip[]): Clip[] {
  return clips
    .filter((c) => c.track === 'caption' && c.status !== 'rejected' && c.payload.type === 'caption')
    .sort((a, b) => a.start - b.start);
}

export function captionsToSrt(clips: Clip[]): string {
  return sortedCaptionClips(clips)
    .map((c, idx) => {
      const text = c.payload.type === 'caption' ? c.payload.data.text.trim() : '';
      return `${idx + 1}\n${formatSRTTimecode(c.start)} --> ${formatSRTTimecode(c.end)}\n${text}`;
    })
    .join('\n\n');
}

export function captionsToVtt(clips: Clip[]): string {
  const body = sortedCaptionClips(clips)
    .map((c, idx) => {
      const text = c.payload.type === 'caption' ? c.payload.data.text.trim() : '';
      const s = formatSRTTimecode(c.start).replace(',', '.');
      const e = formatSRTTimecode(c.end).replace(',', '.');
      return `${idx + 1}\n${s} --> ${e}\n${text}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
}

export function captionsToTxt(clips: Clip[]): string {
  return sortedCaptionClips(clips)
    .map((c) => (c.payload.type === 'caption' ? c.payload.data.text.trim() : ''))
    .filter(Boolean)
    .join('\n');
}
