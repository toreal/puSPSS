import type { CellValue } from '../engine/types';
import { tx } from '../i18n';

export type { CellValue };
export type VarType = 'numeric' | 'text' | 'date';
export type Measure = 'nominal' | 'ordinal' | 'continuous';

export interface ValueLabel {
  value: number | string;
  label: string;
}

export type RecodeFrom =
  | { kind: 'value'; value: number | string }
  | { kind: 'range'; lo: number | null; hi: number | null }
  | { kind: 'missing' }
  | { kind: 'else' };

export interface RecodeRule {
  from: RecodeFrom;
  /** 'copy' 表示保留原值；null 表示設為遺漏值 */
  to: number | string | null | 'copy';
  toKind: 'value' | 'copy' | 'missing';
}

/** 以規則形式保存的轉換；來源資料變動時自動重算 */
export type Transform =
  | { kind: 'compute'; expr: string }
  | { kind: 'recode'; source: string; rules: RecodeRule[] }
  | { kind: 'reverse'; source: string; min: number; max: number };

export interface Variable {
  id: string;
  name: string;
  type: VarType;
  measure: Measure;
  label: string;
  valueLabels: ValueLabel[];
  missing: (number | string)[];
  decimals: number;
  transform?: Transform;
}

export interface Dataset {
  vars: Variable[];
  cols: Record<string, CellValue[]>;
  nrow: number;
}

export const MAX_ROWS = 50_000;
export const MAX_VARS = 200;

let seq = 0;
export function newId(): string {
  seq += 1;
  return `v${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function emptyDataset(): Dataset {
  return { vars: [], cols: {}, nrow: 0 };
}

export function isMissing(v: CellValue, variable: Variable): boolean {
  if (v === null || v === undefined || v === '') return true;
  if (typeof v === 'number' && Number.isNaN(v)) return true;
  return variable.missing.some((m) => m === v || String(m) === String(v));
}

/** 把使用者輸入的文字轉成儲存值 */
export function parseCell(text: string, type: VarType): CellValue {
  const t = text.trim();
  if (t === '') return null;
  if (type === 'numeric') {
    const n = Number(t.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return t;
}

export function isNumericText(t: string): boolean {
  if (t.trim() === '') return false;
  return Number.isFinite(Number(t.trim().replace(/,(?=\d{3}(\D|$))/g, '')));
}

const DATE_RE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/;

/**
 * 自動推斷變數類型與測量尺度：
 * 數值且相異值少於 10 個預設為名義，其餘數值為連續，文字為名義。
 */
export function inferColumn(raw: (string | number | null)[]): { type: VarType; measure: Measure; values: CellValue[]; decimals: number } {
  let allNum = true;
  let allDate = true;
  let any = false;
  for (const v of raw) {
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) continue;
    any = true;
    if (typeof v === 'number') {
      allDate = false;
      continue;
    }
    if (!isNumericText(v)) allNum = false;
    if (!DATE_RE.test(v.trim())) allDate = false;
    if (!allNum && !allDate) break;
  }
  if (!any) return { type: 'numeric', measure: 'continuous', values: raw.map(() => null), decimals: 0 };
  if (allNum) {
    const values = raw.map((v) => (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : v === null || v === undefined ? null : parseCell(String(v), 'numeric')));
    const distinct = new Set<number>();
    let decimals = 0;
    for (const v of values) {
      if (typeof v !== 'number') continue;
      if (distinct.size < 10) distinct.add(v);
      if (!Number.isInteger(v)) {
        const d = (String(v).split('.')[1] ?? '').length;
        if (d > decimals) decimals = Math.min(d, 4);
      }
    }
    return { type: 'numeric', measure: distinct.size < 10 ? 'nominal' : 'continuous', values, decimals };
  }
  const values = raw.map((v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim()));
  return { type: allDate ? 'date' : 'text', measure: 'nominal', values, decimals: 0 };
}

export function uniqueName(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  let name = base.trim() || tx('Variables');
  if (!set.has(name)) return name;
  for (let i = 2; ; i++) {
    name = `${base}_${i}`;
    if (!set.has(name)) return name;
  }
}

/** 變數名稱：英數字與中文皆可，不可重複、不可空白 */
export function validateName(name: string, others: string[]): string | null {
  const n = name.trim();
  if (!n) return tx('The variable name cannot be empty');
  if (/[`"'\\,()\[\]{}]/.test(n)) return tx('The variable name cannot contain quotes, parentheses, commas or backslashes');
  if (/^\d/.test(n)) return tx('The variable name cannot start with a digit');
  if (/\s/.test(n)) return tx('The variable name cannot contain spaces');
  if (others.includes(n)) return tx('The variable name “{0}” already exists', n);
  return null;
}

export function displayValue(v: CellValue, variable: Variable, showLabels: boolean): string {
  if (v === null || v === undefined) return '';
  if (showLabels && variable.valueLabels.length) {
    const hit = variable.valueLabels.find((l) => l.value === v || String(l.value) === String(v));
    if (hit) return hit.label;
  }
  if (typeof v === 'number') {
    if (variable.type !== 'numeric') return String(v);
    return Number.isInteger(v) && variable.decimals === 0 ? String(v) : v.toFixed(variable.decimals);
  }
  return String(v);
}
