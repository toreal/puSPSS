// 3D 散佈圖的座標軸刻度與座標換算（不依賴 three.js，可單獨測試）。

export interface Axis {
  /** 座標軸範圍（已擴到整齊的刻度上） */
  min: number;
  max: number;
  ticks: number[];
  /** 刻度標籤的小數位數 */
  decimals: number;
}

/** 整齊的刻度：間距取 1、2、5 × 10ⁿ，範圍向外擴到刻度上 */
export function niceAxis(lo: number, hi: number, target = 5): Axis {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, ticks: [0, 0.5, 1], decimals: 1 };
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) {
    // 所有數值相同：前後各留一點空間
    const pad = lo === 0 ? 1 : Math.abs(lo) * 0.1;
    lo -= pad;
    hi += pad;
  }
  const raw = (hi - lo) / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const round = (v: number) => Number(v.toFixed(Math.min(12, decimals + 2)));
  const min = round(Math.floor(lo / step + 1e-9) * step);
  const max = round(Math.ceil(hi / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let i = 0; ; i++) {
    const v = round(min + i * step);
    if (v > max + step * 1e-6) break;
    ticks.push(v);
  }
  return { min, max, ticks, decimals };
}

export function formatTick(v: number, decimals: number): string {
  const s = v.toFixed(decimals);
  return s === '-0' || /^-0\.0+$/.test(s) ? s.slice(1) : s;
}

/** 資料值換成 [-1, 1] 的立方體座標 */
export function toUnit(v: number, axis: Axis): number {
  return ((v - axis.min) / (axis.max - axis.min)) * 2 - 1;
}

/** 分組用的顏色（與 R 端圖表的彩色配色相同）；沒有分組時用深灰 */
export const GROUP_COLORS = ['#4477AA', '#EE6677', '#228833', '#CCBB44', '#66CCEE', '#AA3377', '#BBBBBB', '#222255'];
export const SINGLE_COLOR = '#3b4a5a';
export const MISSING_COLOR = '#9aa3ad';

export function groupColor(g: number | null | undefined, grouped: boolean): string {
  if (!grouped) return SINGLE_COLOR;
  return g === null || g === undefined ? MISSING_COLOR : GROUP_COLORS[g % GROUP_COLORS.length];
}

/** 迴歸平面的方程式文字，例如 z = 1.20 + 0.35·x − 0.10·y */
export function planeEquation(p: { b0: number; b1: number; b2: number }, names: { x: string; y: string; z: string }): string {
  const f = (v: number) => {
    const a = Math.abs(v);
    return a !== 0 && (a < 0.01 || a >= 100000) ? a.toExponential(2) : a.toFixed(a < 1 ? 3 : 2);
  };
  const term = (v: number, name: string) => ` ${v < 0 ? '−' : '+'} ${f(v)}·${name}`;
  return `${names.z} = ${p.b0 < 0 ? '−' : ''}${f(p.b0)}${term(p.b1, names.x)}${term(p.b2, names.y)}`;
}
