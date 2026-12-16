/**
 * Speeds audio up or slows it down without changing its pitch (WSOLA: overlap-add of short frames,
 * each nudged to line up with the waveform of the one before so voices don't warble).
 *
 * It streams: input is pulled in blocks as it is needed and output is produced in order, so a
 * long sermon never has to sit in memory at once.
 */

export interface StereoPcm {
  left: Float32Array;
  right: Float32Array;
}

/** Returns samples [startSample, startSample + count); anything past the end must be silence. */
export type PcmWindowReader = (startSample: number, count: number) => Promise<StereoPcm>;

const FRAME = 2048; // ~43 ms at 48 kHz
const HOP = FRAME / 2; // output hop; Hann windows at 50% overlap sum to exactly 1
const SEEK = 384; // how far (samples) each frame may move to line up with the last one
const CORR_LEN = 512; // samples compared when lining frames up
const DEC = 4; // coarse search runs on a 4x decimated mono copy
const BLOCK = 48000 * 8; // input fetched 8 s at a time

const HANN = (() => {
  const w = new Float32Array(FRAME);
  for (let n = 0; n < FRAME; n++) w[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / FRAME);
  return w;
})();

/** Clamps a speed to the range the exporter supports. */
export function clampOutputSpeed(speed: number | undefined): number {
  if (!Number.isFinite(speed) || !speed) return 1;
  return Math.max(0.5, Math.min(2, speed));
}

export class TimeStretchStream {
  readonly outputLength: number;

  private cacheStart = 0;
  private cacheL = new Float32Array(0);
  private cacheR = new Float32Array(0);
  private cacheDec = new Float32Array(0);

  private accL = new Float32Array(FRAME);
  private accR = new Float32Array(FRAME);
  private frameIdx = 0;
  private prevPos = 0;

  private readyL: Float32Array[] = [];
  private readyR: Float32Array[] = [];
  private readyLen = 0;
  private readyOffset = 0;
  private produced = 0;

  constructor(
    private readonly readInput: PcmWindowReader,
    private readonly inputLength: number,
    private readonly speed: number,
  ) {
    this.outputLength = Math.max(0, Math.ceil(inputLength / speed));
  }

  /** The next `count` output samples (silence once the end is reached). */
  async next(count: number): Promise<StereoPcm> {
    while (this.readyLen - this.readyOffset < count && this.produced < this.outputLength) {
      await this.produceFrame();
    }
    const left = new Float32Array(count);
    const right = new Float32Array(count);
    let filled = 0;
    while (filled < count && this.readyL.length > 0) {
      const l = this.readyL[0];
      const r = this.readyR[0];
      const take = Math.min(count - filled, l.length - this.readyOffset);
      left.set(l.subarray(this.readyOffset, this.readyOffset + take), filled);
      right.set(r.subarray(this.readyOffset, this.readyOffset + take), filled);
      filled += take;
      this.readyOffset += take;
      if (this.readyOffset >= l.length) {
        this.readyL.shift();
        this.readyR.shift();
        this.readyLen -= l.length;
        this.readyOffset = 0;
      }
    }
    return { left, right };
  }

  private async ensure(start: number, end: number) {
    const lo = Math.max(0, start);
    if (lo >= this.cacheStart && end <= this.cacheStart + this.cacheL.length) return;
    const from = Math.max(0, lo - FRAME);
    const len = Math.max(BLOCK, end - from);
    const got = await this.readInput(from, len);
    const L = new Float32Array(len);
    const R = new Float32Array(len);
    L.set(got.left.subarray(0, Math.min(len, got.left.length)));
    R.set((got.right ?? got.left).subarray(0, Math.min(len, (got.right ?? got.left).length)));
    const dec = new Float32Array(Math.floor(len / DEC));
    for (let i = 0; i < dec.length; i++) {
      let s = 0;
      const b = i * DEC;
      for (let j = 0; j < DEC; j++) s += L[b + j] + R[b + j];
      dec[i] = s;
    }
    this.cacheStart = from;
    this.cacheL = L;
    this.cacheR = R;
    this.cacheDec = dec;
  }

  private sampleL(pos: number): number {
    const i = pos - this.cacheStart;
    return pos < 0 || pos >= this.inputLength || i < 0 || i >= this.cacheL.length ? 0 : this.cacheL[i];
  }

  private sampleR(pos: number): number {
    const i = pos - this.cacheStart;
    return pos < 0 || pos >= this.inputLength || i < 0 || i >= this.cacheR.length ? 0 : this.cacheR[i];
  }

  /** Picks the offset (within ±SEEK) where the frame best continues the previous one. */
  private bestOffset(nominal: number, natural: number): number {
    const dec = this.cacheDec;
    const decAt = (pos: number) => Math.floor((pos - this.cacheStart) / DEC);
    const natD = decAt(natural);
    const n = CORR_LEN / DEC;
    const score = (candD: number) => {
      let c = 0;
      let e = 0;
      for (let k = 0; k < n; k++) {
        const a = dec[candD + k] ?? 0;
        c += a * (dec[natD + k] ?? 0);
        e += a * a;
      }
      return e > 1e-9 ? c / Math.sqrt(e) : 0;
    };
    let best = 0;
    let bestScore = score(decAt(nominal));
    for (let d = -SEEK; d <= SEEK; d += DEC) {
      const s = score(decAt(nominal + d));
      if (s > bestScore + 1e-6) {
        bestScore = s;
        best = d;
      }
    }
    // Refine around the coarse pick at full resolution
    const fine = (delta: number) => {
      let c = 0;
      let e = 0;
      for (let k = 0; k < CORR_LEN; k += 2) {
        const a = this.sampleL(nominal + delta + k) + this.sampleR(nominal + delta + k);
        c += a * (this.sampleL(natural + k) + this.sampleR(natural + k));
        e += a * a;
      }
      return e > 1e-9 ? c / Math.sqrt(e) : 0;
    };
    let fineBest = best;
    let fineScore = fine(best);
    for (let d = Math.max(-SEEK, best - DEC + 1); d <= Math.min(SEEK, best + DEC - 1); d++) {
      if (d === best) continue;
      const s = fine(d);
      if (s > fineScore + 1e-6) {
        fineScore = s;
        fineBest = d;
      }
    }
    return fineBest;
  }

  private async produceFrame() {
    const k = this.frameIdx;
    const nominal = Math.round(k * HOP * this.speed);
    let pos = nominal;
    if (k > 0) {
      const natural = this.prevPos + HOP;
      await this.ensure(Math.min(natural, nominal - SEEK), Math.max(natural + CORR_LEN, nominal + SEEK + FRAME) + 1);
      pos = Math.max(0, nominal + this.bestOffset(nominal, natural));
    }
    await this.ensure(pos, pos + FRAME + 1);

    for (let n = 0; n < FRAME; n++) {
      // The very first half-frame has nothing before it to overlap with, so it isn't faded in
      const w = k === 0 && n < HOP ? 1 : HANN[n];
      this.accL[n] += w * this.sampleL(pos + n);
      this.accR[n] += w * this.sampleR(pos + n);
    }
    this.prevPos = pos;
    this.frameIdx++;

    // The first HOP samples are now final
    const outL = this.accL.slice(0, HOP);
    const outR = this.accR.slice(0, HOP);
    this.accL.copyWithin(0, HOP);
    this.accR.copyWithin(0, HOP);
    this.accL.fill(0, FRAME - HOP);
    this.accR.fill(0, FRAME - HOP);
    this.readyL.push(outL);
    this.readyR.push(outR);
    this.readyLen += HOP;
    this.produced += HOP;
  }
}
