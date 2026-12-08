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

export type RItem = RTable | RImage | RGroup | RText;

export type RunResult =
  | { ok: true; n: number; title?: string; items: RItem[]; warnings: string[] }
  | { ok: false; error: string };

export type Role = 'numeric' | 'factor' | 'auto';

export interface RunRequest {
  fn: string;
  args: Record<string, unknown>;
  roles: Record<string, Role>;
}

export interface ChartSpec {
  kind: 'hist' | 'bar' | 'box' | 'scatter' | 'means' | 'qq';
  x?: string;
  y?: string;
  group?: string;
  title?: string;
  xlab?: string;
  ylab?: string;
  density?: boolean;
  regline?: boolean;
  percent?: boolean;
  error?: 'ci' | 'se' | 'none';
  width?: number;
  height?: number;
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
}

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
  run(req: RunRequest): Promise<RunResult>;
  chart(spec: ChartSpec): Promise<RunResult>;
  readSav(bytes: Uint8Array): Promise<SavData>;
  writeSav(vars: EngineVarMeta[]): Promise<Uint8Array>;
}
