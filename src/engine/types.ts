// 計算介面：前端只透過這個介面與 R 溝通。
// R 在瀏覽器內 (webR) 或伺服器端執行，只需替換 ComputeEngine 的實作。

export type CellValue = number | string | null;

export interface RCell {
  v: number | string | boolean | null;
  fn?: string[]; // 註腳
  sy?: string; // 顯著性標記等符號
  f?: number; // jmvcore Cell 格式位元：1 組首、2 組尾、4 負值、8 縮排
}

export interface RColumn {
  name: string;
  title: string;
  superTitle: string | null;
  type: 'text' | 'number' | 'integer' | string;
  format: string;
  combineBelow: boolean;
}

export interface RTable {
  type: 'table';
  name: string;
  title: string;
  columns: RColumn[];
  rows: RCell[][];
  notes: string[];
}

export interface RImage {
  type: 'image';
  name: string;
  title: string;
  svg: string;
  width: number;
  height: number;
}

export interface RGroup {
  type: 'group';
  name: string;
  title: string;
  items: RItem[];
}

export interface RText {
  type: 'text' | 'html';
  name: string;
  title: string;
  content: string;
}

/** 3D 散佈圖：R 只負責挑出有效的觀察值與計算迴歸平面，由前端以 three.js 繪製 */
export interface RPlot3D {
  type: 'plot3d';
  name: string;
  title: string;
  x: number[];
  y: number[];
  z: number[];
  /** 各點在原始資料中的列號（從 1 起算） */
  rows: number[];
  /** 分組：各點的組別索引（從 0 起算）與組別名稱；分組變數為遺漏值的點是 null */
  g?: (number | null)[];
  levels?: string[];
  labels: { x: string; y: string; z: string; group?: string };
  /** 迴歸平面 z = b0 + b1·x + b2·y */
  plane?: { b0: number; b1: number; b2: number; r2: number } | null;
  /** 從每個點畫垂直線到底面 */
  drop: boolean;
  /** 點的大小倍率 */
  size: number;
  width: number;
  height: number;
}

export type RItem = RTable | RImage | RGroup | RText | RPlot3D;

/** 分析產生、可存回資料集的變數（例如集群成員）；values 與資料列對齊，未納入分析的列為 null */
export interface SavedVar {
  name: string;
  label: string;
  values: (number | null)[];
}

export type RunResult =
  | { ok: true; n: number; title?: string; items: RItem[]; warnings: string[]; saved?: SavedVar[] }
  | { ok: false; error: string };

export type Role = 'numeric' | 'factor' | 'auto';

/** 個別結果專用的觀察值設定：取代全域的分割、加權與篩選（SPSS 語法逐段生效時使用） */
export interface CaseScope {
  split: string[];
  splitMode: 'separate' | 'compare';
  weight: string | null;
  /** 篩選遮罩；null 表示不篩選 */
  filter: boolean[] | null;
}

export interface RunRequest {
  scope?: CaseScope;
  fn: string;
  args: Record<string, unknown>;
  roles: Record<string, Role>;
  /** 'pu' 表示呼叫 runtime.R 內自行實作的分析（jmv 沒有的，例如集群分析）；未指定時呼叫 jmv */
  pkg?: 'pu';
  /** 附加在結果後面的自訂表格（runtime.R 的 pu_an_<fn>），例如 jmv 沒有的事後比較方法 */
  extra?: { fn: string; args: Record<string, unknown> }[];
}

export interface ChartSpec {
  kind: 'hist' | 'bar' | 'box' | 'scatter' | 'means' | 'qq' | 'barx' | 'line' | 'area' | 'pie' | 'scatmat' | 'scatter3d';
  x?: string;
  y?: string;
  /** 3D 散佈圖的 Z 軸（垂直軸）變數與選項 */
  z?: string;
  zlab?: string;
  plane?: boolean;
  drop?: boolean;
  size?: number;
  group?: string;
  /** 依這個類別變數分成多個小圖 */
  panel?: string;
  /** 散佈圖矩陣的變數 */
  vars?: string[];
  /** 長條圖／折線圖的統計量 */
  stat?: 'count' | 'percent' | 'mean' | 'median' | 'sum';
  /** 有分組變數時長條的排列方式 */
  position?: 'dodge' | 'stack' | 'fill';
  normal?: boolean;
  title?: string;
  xlab?: string;
  ylab?: string;
  density?: boolean;
  regline?: boolean;
  percent?: boolean;
  error?: 'ci' | 'se' | 'none';
  width?: number;
  height?: number;
  scope?: CaseScope;
  /** 圖表編輯器的外觀設定 */
  style?: ChartStyle;
}

export interface ChartStyle {
  /** 配色：grey 灰階（預設）、color 彩色、或自訂的單一顏色（#rrggbb，沒有分組時使用） */
  palette?: 'grey' | 'color';
  color?: string;
  /** 基本字級（pt） */
  fontSize?: number;
  font?: 'sans' | 'serif';
  /** Y 軸與 X 軸（連續軸才有效）的範圍與刻度間距 */
  ymin?: number;
  ymax?: number;
  ystep?: number;
  xmin?: number;
  xmax?: number;
  xstep?: number;
  grid?: boolean;
  legend?: 'bottom' | 'right' | 'top' | 'none';
  /** 在長條上標示數值 */
  labels?: boolean;
  /** 長條圖轉成橫向 */
  flip?: boolean;
}

export interface EngineVarMeta {
  id: string;
  name: string;
  type: 'numeric' | 'text' | 'date';
  measure: 'nominal' | 'ordinal' | 'continuous';
  label: string;
  valueLabels: { value: number | string; label: string }[];
  missing: (number | string)[];
  decimals?: number;
}

export interface SyncPayload {
  /** 內容有變動、需要重新傳給 R 的欄 */
  changed: { id: string; values: CellValue[] }[];
  /** 目前存在的所有欄 id（其餘從 R 端移除） */
  ids: string[];
  vars: EngineVarMeta[];
  /** 篩選遮罩；null 表示不篩選 */
  filter: boolean[] | null;
  /** 分割檔案：分組變數名稱；每一組各做一次分析 */
  split?: string[];
  /** 加權觀察值：加權變數名稱（次數加權） */
  weight?: string | null;
  /** 分割檔案的輸出方式：separate 依群組分開列出（預設）；compare 併在同一張表比較 */
  splitMode?: 'separate' | 'compare';
}

/** 資料管理作業（聚合、重新架構）：在 R 端計算，回傳新的變數 */
export type DataOp =
  | { op: 'aggregate'; by: string[]; aggs: { src: string; fn: string; name: string }[]; count: string | null; mode: 'replace' | 'add' }
  | {
      op: 'tolong';
      keep: string[];
      /** 只有一組要堆疊的變數時的寫法 */
      stack?: string[];
      valueName?: string;
      /** 同時建立多個目標變數：每一組的變數個數必須相同 */
      stacks?: { name: string; vars: string[] }[];
      indexName: string;
      dropMissing: boolean;
    }
  | { op: 'transpose'; vars: string[]; names: string | null }
  | { op: 'towide'; id: string[]; index: string; values: string[]; keep: string[] };

export type DataOpResult = ({ ok: true; weighted?: boolean } & SavData) | { ok: false; error: string };

export interface EngineInfo {
  r: string;
  jmv: string;
  jmvcore: string;
  ggplot2: string;
}

export interface SavData {
  n: number;
  vars: {
    name: string;
    type: 'numeric' | 'text' | 'date';
    label: string;
    measure: string | null;
    valueLabels: { value: number | string; label: string }[];
    missing: (number | string)[];
    values: CellValue[];
  }[];
}

export interface ProgressEvent {
  stage: 'runtime' | 'packages' | 'unpack' | 'init' | 'ready';
  loaded?: number;
  total?: number;
}

export interface ComputeEngine {
  init(onProgress?: (p: ProgressEvent) => void): Promise<EngineInfo>;
  sync(payload: SyncPayload): Promise<void>;
  /** R 端自行產生的文字（圖表座標軸等）改用這份字典；null 表示預設的中文 */
  setLang(dict: Record<string, string> | null): Promise<void>;
  run(req: RunRequest): Promise<RunResult>;
  chart(spec: ChartSpec): Promise<RunResult>;
  readSav(bytes: Uint8Array): Promise<SavData>;
  writeSav(vars: EngineVarMeta[]): Promise<Uint8Array>;
  dataOp(op: DataOp): Promise<DataOpResult>;
}
