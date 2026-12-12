// 3D 散佈圖的 three.js 場景。這個檔案只在畫 3D 圖時才動態載入（three.js 不進主程式）。
// 座標：資料的 x 向右、y 向畫面深處、z 向上；對應 three.js 的 X、−Z、Y（維持右手座標系）。
// 資料先換算到 [-1, 1] 的立方體，三個軸等長，與各變數的單位無關。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { RPlot3D } from '../engine/types';
import { formatTick, groupColor, niceAxis, toUnit, type Axis } from './scale';

export interface ViewState {
  /** 相機位置（看向原點） */
  position: [number, number, number];
  target: [number, number, number];
}

export type ViewPreset = 'reset' | 'xy' | 'xz' | 'yz';

export interface Hit {
  /** 點在 item.x / y / z 裡的索引 */
  index: number;
  clientX: number;
  clientY: number;
}

export interface Plot3DHandle {
  setView(view: ViewPreset): void;
  setAutoRotate(on: boolean): void;
  /** 旋轉（弧度）：az 繞垂直軸，el 上下 */
  rotate(az: number, el: number): void;
  zoom(factor: number): void;
  /** 滾輪縮放只在使用者點選圖表後啟用，以免捲動結果時被圖表攔截 */
  setWheelZoom(on: boolean): void;
  getState(): ViewState;
  /** 目前視角的截圖（含圖例），scale 為解析度倍率 */
  snapshot(scale?: number): HTMLCanvasElement;
  dispose(): void;
}

export interface Plot3DOptions {
  width: number;
  height: number;
  state?: ViewState;
  onHover?: (hit: Hit | null) => void;
  onViewChange?: (state: ViewState) => void;
}

const DEFAULT_VIEW: ViewState = { position: [3.6, 2.6, 4.7], target: [0, -0.05, 0] };
const DIST = Math.hypot(...DEFAULT_VIEW.position);
const INK = '#2b3440';
const GRID = '#c9ced6';
const FONT = '"Noto Sans TC", "Helvetica Neue", Arial, sans-serif';
/** 超過這個點數改用點精靈（不畫球體），以維持互動流暢 */
const SPHERE_LIMIT = 4000;

/** 文字畫在 canvas 上做成貼圖：截圖時文字也在圖裡，不依賴 DOM */
function textSprite(text: string, opts: { size?: number; bold?: boolean; color?: string } = {}): THREE.Sprite {
  const px = 64;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `${opts.bold ? '700' : '400'} ${px}px ${FONT}`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 16;
  const h = Math.ceil(px * 1.35);
  canvas.width = w;
  canvas.height = h;
  ctx.font = font;
  ctx.fillStyle = opts.color ?? INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
  const height = opts.size ?? 0.125;
  sprite.scale.set((height * w) / h, height, 1);
  return sprite;
}

function lines(points: number[], color: string, opacity = 1): THREE.LineSegments {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
}

/** 立方體某一面的格線；axis 是固定的那一軸（0 = X、1 = Y、2 = Z），at 是 −1 或 +1 */
function wallGrid(axis: 0 | 1 | 2, at: number, ticksA: number[], ticksB: number[]): THREE.LineSegments {
  const [a, b] = ([0, 1, 2] as const).filter((k) => k !== axis);
  const pts: number[] = [];
  const push = (va: number, vb: number) => {
    const p = [0, 0, 0];
    p[axis] = at;
    p[a] = va;
    p[b] = vb;
    pts.push(...p);
  };
  for (const t of ticksA) {
    push(t, -1);
    push(t, 1);
  }
  for (const t of ticksB) {
    push(-1, t);
    push(1, t);
  }
  return lines(pts, GRID);
}

export function createPlot3D(canvas: HTMLCanvasElement, item: RPlot3D, opts: Plot3DOptions): Plot3DHandle {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  renderer.setPixelRatio(ratio);
  renderer.setSize(opts.width, opts.height, false);
  renderer.setClearColor('#ffffff');
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, opts.width / opts.height, 0.1, 50);
  // 光源跟著相機：轉到哪個角度，球體的明暗都一致
  scene.add(new THREE.AmbientLight('#ffffff', 2.1));
  const lamp = new THREE.DirectionalLight('#ffffff', 1.6);
  lamp.position.set(-1.2, 1.6, 2);
  camera.add(lamp);
  scene.add(camera);

  const disposables: { dispose(): void }[] = [];
  const track = <T extends THREE.Object3D>(obj: T): T => {
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) disposables.push(m.geometry);
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      for (const one of Array.isArray(mat) ? mat : mat ? [mat] : []) {
        disposables.push(one);
        const map = (one as THREE.SpriteMaterial).map;
        if (map) disposables.push(map);
      }
    });
    return obj;
  };

  // ---- 座標軸 ------------------------------------------------------------
  const range = (v: number[]) => v.reduce<[number, number]>((r, x) => [Math.min(r[0], x), Math.max(r[1], x)], [Infinity, -Infinity]);
  const ax: { x: Axis; y: Axis; z: Axis } = { x: niceAxis(...range(item.x)), y: niceAxis(...range(item.y)), z: niceAxis(...range(item.z)) };
  // 資料座標 -> three.js 座標
  const P = (x: number, y: number, z: number) => new THREE.Vector3(toUnit(x, ax.x), toUnit(z, ax.z), -toUnit(y, ax.y));
  const ux = ax.x.ticks.map((t) => toUnit(t, ax.x));
  const uy = ax.y.ticks.map((t) => -toUnit(t, ax.y));
  const uz = ax.z.ticks.map((t) => toUnit(t, ax.z));

  // 六個面的格線：只顯示背對相機的三面（隨視角切換），點才不會被格線擋住
  const walls = {
    xNeg: track(wallGrid(0, -1, uz, uy)),
    xPos: track(wallGrid(0, 1, uz, uy)),
    yNeg: track(wallGrid(1, -1, ux, uy)),
    yPos: track(wallGrid(1, 1, ux, uy)),
    zNeg: track(wallGrid(2, -1, ux, uz)),
    zPos: track(wallGrid(2, 1, ux, uz)),
  };
  for (const w of Object.values(walls)) scene.add(w);
  const box = track(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2, 2, 2)), new THREE.LineBasicMaterial({ color: '#8b93a0' })));
  scene.add(box);

  const tickSprites = {
    x: ax.x.ticks.map((t) => track(textSprite(formatTick(t, ax.x.decimals), { size: 0.125 }))),
    y: ax.y.ticks.map((t) => track(textSprite(formatTick(t, ax.y.decimals), { size: 0.125 }))),
    z: ax.z.ticks.map((t) => track(textSprite(formatTick(t, ax.z.decimals), { size: 0.125 }))),
  };
  const titles = {
    x: track(textSprite(item.labels.x, { bold: true, size: 0.15 })),
    y: track(textSprite(item.labels.y, { bold: true, size: 0.15 })),
    z: track(textSprite(item.labels.z, { bold: true, size: 0.15 })),
  };
  for (const s of [...tickSprites.x, ...tickSprites.y, ...tickSprites.z, titles.x, titles.y, titles.z]) scene.add(s);

  /** 依相機位置決定哪三面畫格線、刻度與軸名稱放在哪一條邊（永遠放在靠近觀看者、不擋住資料的邊） */
  const layout = () => {
    const c = camera.position;
    const floor = c.y >= 0 ? -1 : 1; // 相機在上方時底面在下
    const nearX = c.x >= 0 ? 1 : -1;
    const nearZ = c.z >= 0 ? 1 : -1;
    walls.yNeg.visible = floor === -1;
    walls.yPos.visible = floor === 1;
    walls.xNeg.visible = nearX === 1;
    walls.xPos.visible = nearX === -1;
    walls.zNeg.visible = nearZ === 1;
    walls.zPos.visible = nearZ === -1;
    const off = 0.17;
    const far = 0.46;
    // X 軸：底面靠近相機的那條邊
    tickSprites.x.forEach((s, i) => s.position.set(ux[i], floor + floor * off * 0.6, nearZ * (1 + off)));
    titles.x.position.set(0, floor + floor * off * 0.9, nearZ * (1 + far));
    // Y 軸（深度）：底面靠近相機的另一條邊
    tickSprites.y.forEach((s, i) => s.position.set(nearX * (1 + off), floor + floor * off * 0.6, uy[i]));
    titles.y.position.set(nearX * (1 + far), floor + floor * off * 0.9, 0);
    // Z 軸（垂直）：位在輪廓上的那條垂直邊
    const zx = -nearX;
    const zz = nearZ;
    tickSprites.z.forEach((s, i) => s.position.set(zx * (1 + off), uz[i], zz * (1 + off)));
    titles.z.position.set(zx * (1 + far), 0, zz * (1 + far));
    // 正對某個平面看時，垂直於畫面的那一軸縮成一個點，刻度會疊在一起：不顯示
    const dir = c.clone().sub(controls.target).normalize();
    const show = (sprites: THREE.Sprite[], title: THREE.Sprite, along: number) => {
      const on = Math.abs(along) < 0.96;
      title.visible = on;
      for (const sp of sprites) sp.visible = on;
    };
    show(tickSprites.x, titles.x, dir.x);
    show(tickSprites.y, titles.y, dir.z);
    show(tickSprites.z, titles.z, dir.y);
  };

  // ---- 資料點 ------------------------------------------------------------
  const n = item.x.length;
  const grouped = !!item.levels?.length;
  const colorOf = (i: number) => new THREE.Color(groupColor(item.g?.[i], grouped));
  const radius = 0.034 * Math.max(0.3, Math.min(3, item.size || 1)) * (n > 800 ? 0.8 : 1);
  let pointObj: THREE.InstancedMesh | THREE.Points;
  if (n <= SPHERE_LIMIT) {
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(radius, 16, 12), new THREE.MeshLambertMaterial(), n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      m.setPosition(P(item.x[i], item.y[i], item.z[i]));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, colorOf(i));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    pointObj = mesh;
  } else {
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      P(item.x[i], item.y[i], item.z[i]).toArray(pos, i * 3);
      colorOf(i).toArray(col, i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    pointObj = new THREE.Points(geo, new THREE.PointsMaterial({ size: radius * 1.6, vertexColors: true, sizeAttenuation: true }));
  }
  scene.add(track(pointObj));

  if (item.drop) {
    const pts: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = P(item.x[i], item.y[i], item.z[i]);
      pts.push(p.x, p.y, p.z, p.x, -1, p.z);
    }
    scene.add(track(lines(pts, '#8b93a0', 0.45)));
  }

  // ---- 迴歸平面 z = b0 + b1 x + b2 y --------------------------------------
  if (item.plane) {
    const { b0, b1, b2 } = item.plane;
    const zAt = (x: number, y: number) => b0 + b1 * x + b2 * y;
    const corner = (x: number, y: number) => P(x, y, zAt(x, y));
    const c = [corner(ax.x.min, ax.y.min), corner(ax.x.max, ax.y.min), corner(ax.x.max, ax.y.max), corner(ax.x.min, ax.y.max)];
    // 超出垂直範圍的部分裁掉，平面才不會穿出立方體
    const clip = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 1), new THREE.Plane(new THREE.Vector3(0, -1, 0), 1)];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([c[0], c[1], c[2], c[0], c[2], c[3]].flatMap((v) => v.toArray()), 3));
    scene.add(track(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#4477AA', transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: clip }))));
    const pts: number[] = [];
    const K = 8;
    for (let k = 0; k <= K; k++) {
      const x = ax.x.min + ((ax.x.max - ax.x.min) * k) / K;
      const y = ax.y.min + ((ax.y.max - ax.y.min) * k) / K;
      pts.push(...corner(x, ax.y.min).toArray(), ...corner(x, ax.y.max).toArray(), ...corner(ax.x.min, y).toArray(), ...corner(ax.x.max, y).toArray());
    }
    const grid = lines(pts, '#4477AA', 0.55);
    (grid.material as THREE.LineBasicMaterial).clippingPlanes = clip;
    scene.add(track(grid));
  }

  // ---- 視角控制 ----------------------------------------------------------
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.enableZoom = false;
  controls.minDistance = 3;
  controls.maxDistance = 20;
  controls.autoRotateSpeed = 2.4;
  controls.zoomSpeed = 0.8;

  const applyState = (s: ViewState) => {
    camera.position.set(...s.position);
    controls.target.set(...s.target);
    controls.update();
  };
  const getState = (): ViewState => ({ position: camera.position.toArray() as [number, number, number], target: controls.target.toArray() as [number, number, number] });

  let disposed = false;
  let raf = 0;
  const render = () => {
    if (disposed) return;
    layout();
    renderer.render(scene, camera);
  };
  const loop = () => {
    raf = 0;
    if (disposed || !controls.autoRotate) return;
    controls.update(); // 觸發 change -> render
    raf = requestAnimationFrame(loop);
  };
  controls.addEventListener('change', () => {
    render();
    opts.onViewChange?.(getState());
  });
  applyState(opts.state ?? DEFAULT_VIEW);
  render();
  // 貼圖字型若晚一點才載入完成，再畫一次
  void document.fonts?.ready.then(render);

  // ---- 滑鼠懸停：顯示觀察值 ------------------------------------------------
  const ray = new THREE.Raycaster();
  ray.params.Points = { threshold: radius * 1.2 };
  let hoverQueued = false;
  let lastMove: PointerEvent | null = null;
  const pick = () => {
    hoverQueued = false;
    if (disposed || !lastMove || !opts.onHover) return;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((lastMove.clientX - rect.left) / rect.width) * 2 - 1, -((lastMove.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(pointObj, false)[0];
    const index = hit ? (hit.instanceId ?? hit.index) : undefined;
    opts.onHover(index === undefined ? null : { index, clientX: lastMove.clientX, clientY: lastMove.clientY });
  };
  const onMove = (e: PointerEvent) => {
    lastMove = e;
    if (e.buttons) return opts.onHover?.(null); // 拖曳旋轉時不顯示
    if (!hoverQueued) {
      hoverQueued = true;
      requestAnimationFrame(pick);
    }
  };
  const onLeave = () => {
    lastMove = null;
    opts.onHover?.(null);
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);

  const VIEWS: Record<ViewPreset, [number, number, number]> = {
    reset: DEFAULT_VIEW.position,
    // 正對某一個平面看（略偏一點，避免軌道控制在正上方時方向不定）
    xy: [0, DIST, 0.001],
    xz: [0, 0, DIST],
    yz: [DIST, 0, 0],
  };

  return {
    setView(view) {
      applyState({ position: VIEWS[view], target: view === 'reset' ? DEFAULT_VIEW.target : [0, 0, 0] });
      render();
    },
    setAutoRotate(on) {
      controls.autoRotate = on;
      if (on && !raf) raf = requestAnimationFrame(loop);
    },
    rotate(az, el) {
      const off = camera.position.clone().sub(controls.target);
      const sph = new THREE.Spherical().setFromVector3(off);
      sph.theta += az;
      sph.phi = Math.max(0.02, Math.min(Math.PI - 0.02, sph.phi + el));
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
      controls.update();
      render();
    },
    zoom(factor) {
      const off = camera.position.clone().sub(controls.target);
      off.setLength(Math.max(controls.minDistance, Math.min(controls.maxDistance, off.length() * factor)));
      camera.position.copy(controls.target).add(off);
      controls.update();
      render();
    },
    setWheelZoom(on) {
      controls.enableZoom = on;
    },
    getState,
    snapshot(scale = 2) {
      renderer.setPixelRatio(scale);
      renderer.setSize(opts.width, opts.height, false);
      render();
      const out = document.createElement('canvas');
      out.width = opts.width * scale;
      out.height = opts.height * scale;
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, 0, 0, out.width, out.height);
      drawLegend(ctx, item, scale, opts.width);
      renderer.setPixelRatio(ratio);
      renderer.setSize(opts.width, opts.height, false);
      render();
      return out;
    },
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      controls.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

/** 截圖用的圖例（畫面上的圖例是 HTML，不在 WebGL 畫布裡） */
function drawLegend(ctx: CanvasRenderingContext2D, item: RPlot3D, scale: number, width: number) {
  if (!item.levels?.length) return;
  const fs = 12 * scale;
  const pad = 8 * scale;
  const row = 17 * scale;
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fs}px ${FONT}`;
  const title = item.labels.group ?? '';
  let w = ctx.measureText(title).width;
  ctx.font = `400 ${fs}px ${FONT}`;
  for (const l of item.levels) w = Math.max(w, ctx.measureText(l).width + 16 * scale);
  const x0 = width * scale - w - pad * 2;
  let y = pad + row / 2;
  ctx.fillStyle = INK;
  ctx.font = `700 ${fs}px ${FONT}`;
  ctx.fillText(title, x0, y);
  ctx.font = `400 ${fs}px ${FONT}`;
  item.levels.forEach((l, i) => {
    y += row;
    ctx.fillStyle = groupColor(i, true);
    ctx.beginPath();
    ctx.arc(x0 + 5 * scale, y, 5 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.fillText(l, x0 + 16 * scale, y);
  });
}

const canvasBlob = (c: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'));

/** 不在畫面上的 3D 圖（匯出報告時）：暫時建立一個場景畫成 PNG */
export async function renderPlot3DPng(item: RPlot3D, state: ViewState | undefined, scale = 2): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const h = createPlot3D(canvas, item, { width: item.width, height: item.height, state });
  try {
    await document.fonts?.ready;
    return await canvasBlob(h.snapshot(scale));
  } finally {
    h.dispose();
  }
}

export { canvasBlob };
