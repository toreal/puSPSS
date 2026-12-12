// 3D 圖的截圖入口（匯出 HTML / Word、複製圖表時使用）。這個檔案不直接引用 three.js：
// 畫面上有這張圖時用目前的視角截圖；不在畫面上時，動態載入場景、用上次的視角另外畫一張。
import type { RPlot3D } from '../engine/types';
import type { ViewState } from './scene';

/** 畫面上的 3D 圖登記的截圖函數 */
export const liveSnapshots = new WeakMap<RPlot3D, (scale: number) => HTMLCanvasElement>();
/** 使用者最後轉到的視角 */
export const viewStates = new WeakMap<RPlot3D, ViewState>();

export async function plot3dPng(item: RPlot3D, scale = 2): Promise<Blob> {
  const scene = await import('./scene');
  const live = liveSnapshots.get(item);
  if (live) return scene.canvasBlob(live(scale));
  return scene.renderPlot3DPng(item, viewStates.get(item), scale);
}
