// 匯入、匯出與專案檔。
import Papa from 'papaparse';
import type { SavData } from '../engine/types';
import { MAX_ROWS, MAX_VARS, inferColumn, newId, uniqueName, type CellValue, type Dataset, type Measure, type VarType, type Variable } from './model';
import { readSavMeasures } from './sav';
import { DEFAULT_SETTINGS, type Block, type FilterState, type Settings } from './store';

// ---- 文字檔 ---------------------------------------------------------------

export type Encoding = 'utf-8' | 'big5' | 'utf-16le';

/** 自動偵測編碼：有 BOM 依 BOM；能以嚴格 UTF-8 解碼就是 UTF-8；否則視為 Big5 */
export function detectEncoding(bytes: Uint8Array): Encoding {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'big5';
  }
}

export function decodeText(bytes: Uint8Array, encoding: Encoding): string {
  return new TextDecoder(encoding).decode(bytes).replace(/^\uFEFF/, '');
}

export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 10).join('\n');
  const count = (d: string) => sample.split(d).length - 1;
  const cands: [string, number][] = [
    ['\t', count('\t')],
    [',', count(',')],
    [';', count(';')],
  ];
  cands.sort((a, b) => b[1] - a[1]);
  return cands[0][1] > 0 ? cands[0][0] : ',';
}

export function parseDelimited(text: string, delimiter: string): string[][] {
  const res = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: 'greedy' });
  return res.data;
}

// ---- 表格 -> 資料集 --------------------------------------------------------

export interface ColumnOverride {
  type?: VarType;
  measure?: Measure;
}

export interface BuildResult {
  ds: Dataset;
  /** 超過上限時的提示（不靜默截斷） */
  warnings: string[];
}

export function buildDataset(
  rows: (string | number | null)[][],
  header: boolean,
  overrides: Record<number, ColumnOverride> = {},
  missingCodes: (number | string)[] = [],
): BuildResult {
  const warnings: string[] = [];
  let ncol = rows.reduce((m, r) => Math.max(m, r.length), 0);
  let body = header ? rows.slice(1) : rows;
  if (body.length > MAX_ROWS) {
    warnings.push(`檔案有 ${body.length.toLocaleString()} 列，超過上限 ${MAX_ROWS.toLocaleString()} 列，只匯入前 ${MAX_ROWS.toLocaleString()} 列。`);
    body = body.slice(0, MAX_ROWS);
  }
  if (ncol > MAX_VARS) {
    warnings.push(`檔案有 ${ncol} 欄，超過上限 ${MAX_VARS} 個變數，只匯入前 ${MAX_VARS} 欄。`);
    ncol = MAX_VARS;
  }
  const vars: Variable[] = [];
  const cols: Record<string, CellValue[]> = {};
  const names: string[] = [];
  for (let j = 0; j < ncol; j++) {
    const raw = body.map((r) => (r[j] === undefined ? null : r[j]));
    const inf = inferColumn(raw);
    const ov = overrides[j] ?? {};
    let type = ov.type ?? inf.type;
    let values = inf.values;
    if (type !== inf.type) {
      values =
        type === 'numeric'
          ? raw.map((v) => {
              if (v === null || String(v).trim() === '') return null;
              const n = Number(String(v).trim());
              return Number.isFinite(n) ? n : null;
            })
          : raw.map((v) => (v === null || String(v).trim() === '' ? null : String(v).trim()));
    }
    let measure = ov.measure ?? (type === inf.type ? inf.measure : type === 'numeric' ? 'continuous' : 'nominal');
    if (type !== 'numeric' && measure === 'continuous') measure = 'nominal';
    const headerName = header ? String(rows[0]?.[j] ?? '').trim().replace(/[\s`"'\\,()\[\]{}]+/g, '_') : '';
    const base = headerName && !/^\d/.test(headerName) ? headerName : headerName ? `V${headerName}` : `V${j + 1}`;
    const name = uniqueName(base, names);
    names.push(name);
    const id = newId();
    const missing = missingCodes.filter((m) => (type === 'numeric' ? typeof m === 'number' : true)).filter((m) => values.some((x) => x === m || String(x) === String(m)));
    vars.push({ id, name, type, measure, label: '', valueLabels: [], missing, decimals: type === 'numeric' ? inf.decimals : 0 });
    cols[id] = values;
  }
  return { ds: { vars, cols, nrow: body.length }, warnings };
}

export function parseMissingCodes(text: string): (number | string)[] {
  return text
    .split(/[,，\s]+/)
    .filter(Boolean)
    .map((t) => (Number.isFinite(Number(t)) ? Number(t) : t));
}

// ---- Excel ----------------------------------------------------------------

export async function readWorkbook(bytes: Uint8Array): Promise<{ sheets: string[]; rows: (name: string) => (string | number | null)[][] }> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  return {
    sheets: wb.SheetNames,
    rows: (name) => {
      const raw = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: null, blankrows: false });
      return raw.map((r) =>
        r.map((c) => {
          if (c === null || c === undefined) return null;
          if (c instanceof Date) return c.toISOString().slice(0, 10);
          if (typeof c === 'number') return c;
          if (typeof c === 'boolean') return c ? 1 : 0;
          return String(c);
        }),
      );
    },
  };
}

// ---- 匯出 -----------------------------------------------------------------

export function datasetToRows(ds: Dataset): (string | number | null)[][] {
  const rows: (string | number | null)[][] = [ds.vars.map((v) => v.name)];
  for (let i = 0; i < ds.nrow; i++) rows.push(ds.vars.map((v) => ds.cols[v.id][i] ?? null));
  return rows;
}

export function toDelimited(ds: Dataset, delimiter: string): string {
  return Papa.unparse(datasetToRows(ds).map((r) => r.map((c) => (c === null ? '' : c))), { delimiter, newline: '\r\n' });
}

export async function toXlsx(ds: Dataset): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.aoa_to_sheet(datasetToRows(ds));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '資料');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

export function download(data: string | Uint8Array | Blob, fileName: string, mime: string) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---- SPSS .sav ------------------------------------------------------------

export function datasetFromSav(sav: SavData, bytes?: Uint8Array): BuildResult {
  const warnings: string[] = [];
  // haven 不讀測量尺度，改由檔案字典直接讀取
  const fromFile = bytes ? readSavMeasures(bytes) : null;
  if (fromFile && fromFile.length === sav.vars.length) {
    const names = { nominal: 'nominal', ordinal: 'ordinal', continuous: 'scale' } as const;
    sav = { ...sav, vars: sav.vars.map((v, i) => (fromFile[i] ? { ...v, measure: names[fromFile[i]!] } : v)) };
  }
  let list = sav.vars;
  if (list.length > MAX_VARS) {
    warnings.push(`檔案有 ${list.length} 個變數，超過上限 ${MAX_VARS} 個，只匯入前 ${MAX_VARS} 個。`);
    list = list.slice(0, MAX_VARS);
  }
  const nrow = Math.min(sav.n, MAX_ROWS);
  if (sav.n > MAX_ROWS) warnings.push(`檔案有 ${sav.n.toLocaleString()} 列，超過上限 ${MAX_ROWS.toLocaleString()} 列，只匯入前 ${MAX_ROWS.toLocaleString()} 列。`);
  const vars: Variable[] = [];
  const cols: Record<string, CellValue[]> = {};
  for (const sv of list) {
    const id = newId();
    const values = sv.values.slice(0, nrow).map((x) => (x === undefined ? null : x));
    const inf = inferColumn(values);
    const measure: Measure =
      sv.measure === 'scale' ? (sv.type === 'numeric' ? 'continuous' : 'nominal') : sv.measure === 'ordinal' ? 'ordinal' : sv.measure === 'nominal' ? 'nominal' : sv.type === 'numeric' ? (sv.valueLabels.length ? 'nominal' : inf.measure) : 'nominal';
    vars.push({
      id,
      name: sv.name,
      type: sv.type,
      measure,
      label: sv.label ?? '',
      valueLabels: sv.valueLabels ?? [],
      missing: sv.missing ?? [],
      decimals: sv.type === 'numeric' ? inf.decimals : 0,
    });
    cols[id] = values;
  }
  return { ds: { vars, cols, nrow }, warnings };
}

// ---- 專案檔 ---------------------------------------------------------------

export const PROJECT_FORMAT = 'pustat-project';
export const PROJECT_VERSION = 2;
export const PROJECT_EXT = '.pustat';

export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  savedAt: string;
  app: string;
  dataset: Dataset;
  filter: FilterState;
  blocks: Block[];
  settings: Settings;
  /** 分割檔案的分組變數 id（選填；舊版專案檔沒有） */
  split?: string[];
  splitMode?: 'separate' | 'compare';
  /** 加權變數 id（選填） */
  weight?: string | null;
}

export function serializeProject(p: { ds: Dataset; filter: FilterState; blocks: Block[]; settings: Settings; split?: string[]; splitMode?: 'separate' | 'compare'; weight?: string | null }, app: string): string {
  const file: ProjectFile = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    app,
    dataset: p.ds,
    filter: p.filter,
    blocks: p.blocks.map((b) => (b.kind === 'analysis' ? { kind: b.kind, id: b.id, defId: b.defId, options: b.options, result: b.result, status: 'idle', error: b.error, captions: b.captions, ...(b.scope ? { scope: b.scope } : {}) } : b)),
    settings: p.settings,
    split: p.split ?? [],
    splitMode: p.splitMode ?? 'separate',
    weight: p.weight ?? null,
  };
  return JSON.stringify(file);
}

/** 版本遷移：新版程式必須能開啟舊版專案檔。新增版本時在這裡逐版升級。 */
function migrate(raw: Record<string, unknown>): ProjectFile {
  if (raw.format !== PROJECT_FORMAT) throw new Error('這不是本系統的專案檔');
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) throw new Error('專案檔的版本資訊不正確');
  if (version > PROJECT_VERSION) throw new Error(`這個專案檔是由較新版的程式儲存的（格式版本 ${version}），請更新程式後再開啟。`);
  const f = raw as unknown as ProjectFile;
  if (version < 2) {
    // 格式版本 2：Cox 迴歸類別共變數的參照組預設改為最後一組（與 SPSS 相同）。
    // 舊檔當時是以第一組為參照，明確寫回選項，重新計算後數字才不會改變。
    f.blocks = (f.blocks ?? []).map((b) => (b.kind === 'analysis' && b.defId === 'survCox' && b.options?.opts && b.options.opts.ref === undefined ? { ...b, options: { ...b.options, opts: { ...b.options.opts, ref: 'first' } } } : b));
  }
  return f;
}

/**
 * 舊版專案檔開啟後要提醒使用者的事：哪些結果重新計算後數字會與存檔時不同。
 * 結果在開啟時維持存檔的樣子，資料或選項變動而重算時才會改變。
 */
export function projectNotices(text: string): string[] {
  let raw: { version?: unknown; blocks?: { kind?: string; defId?: string }[] };
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const version = Number(raw.version);
  const ids = new Set((raw.blocks ?? []).filter((b) => b.kind === 'analysis').map((b) => b.defId));
  const out: string[] = [];
  if (version < 2) {
    if (ids.has('mixed')) out.push('線性混合模型：類別變數的參數估計改以最後一組為參照（與 SPSS 相同），AIC、BIC 改採 SPSS 的定義');
    if (ids.has('survKM')) out.push('Kaplan-Meier：中位數改採 SPSS 的定義（累積存活機率第一次降到 0.5 以下的時間），並改列標準誤與以標準誤計算的信賴區間');
    if (ids.has('survCox')) out.push('Cox 迴歸：新分析的參照組預設為最後一組；這個檔案裡原有的 Cox 迴歸已保留為第一組，數字不變');
    if (ids.has('contTablesPaired')) out.push('McNemar 檢定：多列出精確檢定的 p 值');
  }
  return out;
}

export function parseProject(text: string): { ds: Dataset; filter: FilterState; blocks: Block[]; settings: Settings; split: string[]; splitMode: 'separate' | 'compare'; weight: string | null } {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('專案檔已損毀，無法讀取');
  }
  const f = migrate(raw);
  if (!f.dataset || !Array.isArray(f.dataset.vars)) throw new Error('專案檔缺少資料');
  return {
    ds: f.dataset,
    filter: f.filter ?? { expr: '', enabled: false },
    blocks: f.blocks ?? [],
    settings: { ...DEFAULT_SETTINGS, ...(f.settings ?? {}) },
    split: Array.isArray(f.split) ? f.split : [],
    splitMode: f.splitMode === 'compare' ? 'compare' : 'separate',
    weight: typeof f.weight === 'string' ? f.weight : null,
  };
}

const GZIP_MAGIC = [0x1f, 0x8b];

export async function packProject(json: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(json);
  if (typeof CompressionStream === 'undefined') return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function unpackProject(bytes: Uint8Array): Promise<string> {
  if (bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1]) {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  return new TextDecoder().decode(bytes);
}
