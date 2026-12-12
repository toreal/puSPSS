// 3D 散佈圖：可用滑鼠旋轉、縮放的互動圖表（three.js 在第一次用到時才載入）。
import { useEffect, useRef, useState } from 'react';
import { download } from '../data/io';
import type { RPlot3D } from '../engine/types';
import { tx } from '../i18n';
import { liveSnapshots, viewStates } from '../plot3d/registry';
import { groupColor, planeEquation } from '../plot3d/scale';
import type { Hit, Plot3DHandle, ViewPreset, ViewState } from '../plot3d/scene';
import { useStore } from './hooks';

/** 每個結果項目一個編號：項目換新（重新計算）時換一個新的 canvas，舊的 WebGL 內容已釋放不能重用 */
const ids = new WeakMap<RPlot3D, number>();
let nextId = 1;
const idOf = (item: RPlot3D) => {
  if (!ids.has(item)) ids.set(item, nextId++);
  return ids.get(item)!;
};

const num = (v: number) => String(Number(v.toFixed(3)));

export function Plot3DView({ item, name }: { item: RPlot3D; name: string }) {
  const store = useStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handle = useRef<Plot3DHandle | null>(null);
  // 重新計算（例如改了選項）後維持使用者原本轉到的視角
  const lastView = useRef<ViewState | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [auto, setAuto] = useState(false);
  const [hit, setHit] = useState<Hit | null>(null);

  useEffect(() => {
    let cancelled = false;
    let h: Plot3DHandle | null = null;
    setAuto(false);
    setReady(false);
    setFailed(false);
    import('../plot3d/scene')
      .then((scene) => {
        if (cancelled || !canvasRef.current) return;
        h = scene.createPlot3D(canvasRef.current, item, {
          width: item.width,
          height: item.height,
          state: lastView.current,
          onHover: setHit,
          onViewChange: (s) => {
            lastView.current = s;
            viewStates.set(item, s);
          },
        });
        handle.current = h;
        if (lastView.current) viewStates.set(item, lastView.current);
        liveSnapshots.set(item, (scale) => h!.snapshot(scale));
        setReady(true);
      })
      // 瀏覽器不支援 WebGL，或離線時還沒下載過 3D 繪圖程式
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      liveSnapshots.delete(item);
      handle.current = null;
      h?.dispose();
    };
  }, [item]);

  const png = (scale: number) =>
    new Promise<Blob>((resolve, reject) => {
      const h = handle.current;
      if (!h) return reject(new Error('not ready'));
      h.snapshot(scale).toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
    });
  const base = `${name}${item.title ? '_' + item.title : ''}`.replace(/[\\/:*?"<>|\s]+/g, '_');
  const view = (v: ViewPreset) => {
    setAuto(false);
    handle.current?.setAutoRotate(false);
    handle.current?.setView(v);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const h = handle.current;
    if (!h) return;
    const step = 0.12;
    if (e.key === 'ArrowLeft') h.rotate(-step, 0);
    else if (e.key === 'ArrowRight') h.rotate(step, 0);
    else if (e.key === 'ArrowUp') h.rotate(0, -step);
    else if (e.key === 'ArrowDown') h.rotate(0, step);
    else if (e.key === '+' || e.key === '=') h.zoom(0.9);
    else if (e.key === '-') h.zoom(1.1);
    else if (e.key === 'Home') h.setView('reset');
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const g = hit && item.g ? item.g[hit.index] : null;

  return (
    <figure className="rimage r3d">
      <div className="rtools">
        <button
          disabled={!ready}
          onClick={async (e) => {
            e.stopPropagation();
            try {
              await navigator.clipboard.write([new ClipboardItem({ 'image/png': await png(2) })]);
              store.notify(tx('Chart copied. You can paste it straight into Word.'));
            } catch {
              store.notify(tx('The browser did not allow copying images. Please use “Save as PNG” instead.'), 'error');
            }
          }}
        >
          {tx('Copy chart')}
        </button>
        <button
          disabled={!ready}
          onClick={async (e) => {
            e.stopPropagation();
            download(await png(3), `${base}.png`, 'image/png');
          }}
        >
          {tx('Save as PNG')}
        </button>
      </div>
      {item.title && <figcaption>{item.title}</figcaption>}
      {failed ? (
        <p className="rwarn">⚠ {tx('The 3-D chart could not be drawn: this browser does not support WebGL, or the 3-D drawing code has not been downloaded yet (connect to the network once).')}</p>
      ) : (
        <div className="r3d-stage" style={{ width: item.width }} onClick={(e) => e.stopPropagation()}>
          <div className="r3d-bar" role="toolbar" aria-label={tx('3-D view controls')}>
            <button disabled={!ready} onClick={() => view('reset')} title={tx('Back to the default viewing angle')}>
              {tx('Reset view')}
            </button>
            <button disabled={!ready} onClick={() => view('xy')} title={tx('Look straight down (X–Y plane)')}>
              XY
            </button>
            <button disabled={!ready} onClick={() => view('xz')} title={tx('Look from the front (X–Z plane)')}>
              XZ
            </button>
            <button disabled={!ready} onClick={() => view('yz')} title={tx('Look from the side (Y–Z plane)')}>
              YZ
            </button>
            <button disabled={!ready} onClick={() => handle.current?.zoom(0.85)} title={tx('Zoom in')} aria-label={tx('Zoom in')}>
              ＋
            </button>
            <button disabled={!ready} onClick={() => handle.current?.zoom(1.18)} title={tx('Zoom out')} aria-label={tx('Zoom out')}>
              －
            </button>
            <label className="check">
              <input
                type="checkbox"
                checked={auto}
                disabled={!ready}
                onChange={(e) => {
                  setAuto(e.target.checked);
                  handle.current?.setAutoRotate(e.target.checked);
                }}
              />
              {tx('Auto-rotate')}
            </label>
          </div>
          <canvas
            key={idOf(item)}
            ref={canvasRef}
            width={item.width}
            height={item.height}
            style={{ width: item.width, height: item.height }}
            tabIndex={0}
            role="img"
            aria-label={tx('3-D scatterplot of {0}, {1} and {2}. Use the arrow keys to rotate and + / − to zoom.', item.labels.x, item.labels.y, item.labels.z)}
            onPointerDown={(e) => e.currentTarget.focus()}
            onFocus={() => handle.current?.setWheelZoom(true)}
            onBlur={() => handle.current?.setWheelZoom(false)}
            onKeyDown={onKey}
            onContextMenu={(e) => e.preventDefault()}
          />
          {!ready && <div className="r3d-loading">{tx('Loading the 3-D chart…')}</div>}
          {item.levels && item.levels.length > 0 && (
            <ul className="r3d-legend" aria-label={item.labels.group}>
              <li className="head">{item.labels.group}</li>
              {item.levels.map((l, i) => (
                <li key={i}>
                  <span className="dot" style={{ background: groupColor(i, true) }} />
                  {l}
                </li>
              ))}
            </ul>
          )}
          {hit && (
            <div className="r3d-tip" style={{ left: hit.clientX + 14, top: hit.clientY + 14 }} role="status">
              <strong>{tx('Case {0}', item.rows[hit.index])}</strong>
              <span>
                {item.labels.x} = {num(item.x[hit.index])}
              </span>
              <span>
                {item.labels.y} = {num(item.y[hit.index])}
              </span>
              <span>
                {item.labels.z} = {num(item.z[hit.index])}
              </span>
              {item.levels && g !== null && g !== undefined && (
                <span>
                  {item.labels.group} = {item.levels[g]}
                </span>
              )}
            </div>
          )}
        </div>
      )}
      {item.plane && (
        <p className="r3d-note">
          {tx('Regression plane: {0} (R² = {1})', planeEquation(item.plane, item.labels), item.plane.r2.toFixed(3).replace(/^0\./, '.'))}
        </p>
      )}
      {!failed && <p className="r3d-hint">{tx('Drag to rotate, right-drag to pan. Click the chart to zoom with the mouse wheel; the arrow keys also rotate it.')}</p>}
    </figure>
  );
}
