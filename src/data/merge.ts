// 合併檔案：新增觀察值（接在後面）與新增變數（依列順序或索引鍵配對）。
// 只做資料搬移，不做任何統計計算。
import { MAX_ROWS, MAX_VARS, newId, type CellValue, type Dataset, type Variable } from './model';
import { tx } from '../i18n';

export interface CasesPlan {
  /** 兩個檔案都有、類型相容的變數 */
  paired: string[];
  /** 只在目前資料集的變數（新增的觀察值在這些變數為遺漏值） */
  onlyActive: string[];
  /** 只在另一個檔案的變數（會新增；原有觀察值為遺漏值） */
  onlyOther: string[];
  /** 名稱相同但一個是數值、一個是文字，無法合併 */
  conflicts: string[];
}

const isNum = (v: Variable) => v.type === 'numeric';

export function planCases(a: Dataset, b: Dataset): CasesPlan {
  const bByName = new Map(b.vars.map((v) => [v.name, v]));
  const aNames = new Set(a.vars.map((v) => v.name));
  const plan: CasesPlan = { paired: [], onlyActive: [], onlyOther: [], conflicts: [] };
  for (const v of a.vars) {
    const o = bByName.get(v.name);
    if (!o) plan.onlyActive.push(v.name);
    else if (isNum(v) !== isNum(o)) plan.conflicts.push(v.name);
    else plan.paired.push(v.name);
  }
  for (const v of b.vars) if (!aNames.has(v.name)) plan.onlyOther.push(v.name);
  return plan;
}

const nulls = (n: number): CellValue[] => Array.from({ length: n }, () => null);
const column = (ds: Dataset, v: Variable): CellValue[] => {
  const c = ds.cols[v.id] ?? [];
  return Array.from({ length: ds.nrow }, (_, i) => c[i] ?? null);
};
/** 從另一個檔案帶進來的變數：換新的 id，並去掉轉換規則（數值已算好） */
const adopt = (v: Variable): Variable => ({ ...v, id: newId(), transform: undefined, valueLabels: [...v.valueLabels], missing: [...v.missing] });

export type CasesResult = { ds: Dataset; appended: number; added: string[] } | { error: string };

export function mergeCases(a: Dataset, b: Dataset): CasesResult {
  const plan = planCases(a, b);
  if (plan.conflicts.length) {
    return { error: tx('Variable “{0}” is numeric in one file and text in the other, so it cannot be merged. Make the types match on one side, or rename the variable first.', plan.conflicts.join(tx(', '))) };
  }
  if (b.nrow === 0) return { error: tx('The other file has no cases') };
  if (a.nrow + b.nrow > MAX_ROWS) return { error: tx('The merged data would have {0} rows, more than the limit of {1} rows', (a.nrow + b.nrow).toLocaleString(), MAX_ROWS.toLocaleString()) };
  if (a.vars.length + plan.onlyOther.length > MAX_VARS) return { error: tx('The merged data would have {0} variables, more than the limit of {1}', a.vars.length + plan.onlyOther.length, MAX_VARS) };
  const bByName = new Map(b.vars.map((v) => [v.name, v]));
  const vars: Variable[] = [];
  const cols: Record<string, CellValue[]> = {};
  for (const v of a.vars) {
    const o = bByName.get(v.name);
    let nv = v;
    if (o) {
      // 日期與文字合併時視為文字；值標籤與遺漏值以目前資料集為準，沒有設定時才採用另一個檔案的
      if (v.type !== o.type) nv = { ...nv, type: 'text' };
      if (!v.valueLabels.length && o.valueLabels.length) nv = { ...nv, valueLabels: [...o.valueLabels] };
      if (!v.label && o.label) nv = { ...nv, label: o.label };
    }
    vars.push(nv);
    cols[v.id] = [...column(a, v), ...(o ? column(b, o) : nulls(b.nrow))];
  }
  const added: string[] = [];
  for (const o of b.vars) {
    if (!plan.onlyOther.includes(o.name)) continue;
    const nv = adopt(o);
    vars.push(nv);
    cols[nv.id] = [...nulls(a.nrow), ...column(b, o)];
    added.push(nv.name);
  }
  return { ds: { vars, cols, nrow: a.nrow + b.nrow }, appended: b.nrow, added };
}

export type VariablesResult =
  | {
      ds: Dataset;
      /** 新增的變數名稱 */
      added: string[];
      /** 因名稱與目前資料集重複而略過的變數 */
      skipped: string[];
      /** 目前資料集中配對成功的觀察值個數 */
      matched: number;
      /** 目前資料集中在另一個檔案找不到對應的觀察值個數 */
      unmatched: number;
      /** 從另一個檔案加入的觀察值個數 */
      appended: number;
    }
  | { error: string };

/** 可以當作索引鍵的變數：兩個檔案都有、且同為數值或同為文字 */
export function commonKeys(a: Dataset, b: Dataset): string[] {
  return planCases(a, b).paired;
}

/**
 * 新增變數。
 * keys 為空：依列的順序一對一合併。
 * keys 不為空：另一個檔案當作對照表（索引鍵不可重複）；目前資料集的索引鍵可以重複（多對一）。
 * keepUnmatched：把只出現在另一個檔案的觀察值也加進來。
 */
export function mergeVariables(a: Dataset, b: Dataset, keys: string[], keepUnmatched: boolean): VariablesResult {
  const aByName = new Map(a.vars.map((v) => [v.name, v]));
  const bByName = new Map(b.vars.map((v) => [v.name, v]));
  for (const k of keys) {
    const x = aByName.get(k), y = bByName.get(k);
    if (!x || !y) return { error: tx('Key variable “{0}” must exist in both files', k) };
    if (isNum(x) !== isNum(y)) return { error: tx('Key variable “{0}” has different types in the two files (one numeric, one text)', k) };
  }
  const incoming = b.vars.filter((v) => !keys.includes(v.name));
  const take = incoming.filter((v) => !aByName.has(v.name));
  const skipped = incoming.filter((v) => aByName.has(v.name)).map((v) => v.name);
  if (!take.length) return { error: skipped.length ? tx('All variable names in the other file already exist in the current data; there are no variables to add') : tx('The other file has no variables to add') };
  if (a.vars.length + take.length > MAX_VARS) return { error: tx('The merged data would have {0} variables, more than the limit of {1}', a.vars.length + take.length, MAX_VARS) };

  // from[i]：合併後第 i 列取自目前資料集的第幾列（null 表示沒有）；with[i]：取自另一個檔案的第幾列
  const from: (number | null)[] = [];
  const wth: (number | null)[] = [];
  let matched = 0, unmatched = 0, appended = 0;
  if (!keys.length) {
    const n = Math.max(a.nrow, b.nrow);
    for (let i = 0; i < n; i++) {
      from.push(i < a.nrow ? i : null);
      wth.push(i < b.nrow ? i : null);
    }
    matched = Math.min(a.nrow, b.nrow);
    unmatched = Math.max(0, a.nrow - b.nrow);
    appended = Math.max(0, b.nrow - a.nrow);
  } else {
    const keyOf = (ds: Dataset, vs: Variable[], i: number) =>
      JSON.stringify(vs.map((v) => { const x = ds.cols[v.id][i] ?? null; return x === null ? null : isNum(v) ? Number(x) : String(x).trim(); }));
    const aKeys = keys.map((k) => aByName.get(k)!);
    const bKeys = keys.map((k) => bByName.get(k)!);
    const index = new Map<string, number>();
    for (let j = 0; j < b.nrow; j++) {
      const key = keyOf(b, bKeys, j);
      if (index.has(key)) {
        const shown = (JSON.parse(key) as CellValue[]).map((x) => (x === null ? tx('(missing)') : String(x))).join(tx(', '));
        return { error: tx('The key has duplicate values in the other file (e.g. {0}, rows {1} and {2}), so the matching row cannot be determined. Keys must be unique in the other file.', shown, index.get(key)! + 1, j + 1) };
      }
      index.set(key, j);
    }
    const used = new Set<number>();
    for (let i = 0; i < a.nrow; i++) {
      const j = index.get(keyOf(a, aKeys, i));
      from.push(i);
      wth.push(j ?? null);
      if (j === undefined) unmatched++;
      else {
        matched++;
        used.add(j);
      }
    }
    if (keepUnmatched) {
      for (let j = 0; j < b.nrow; j++) {
        if (used.has(j)) continue;
        from.push(null);
        wth.push(j);
        appended++;
      }
    }
  }
  const nrow = from.length;
  if (nrow > MAX_ROWS) return { error: tx('The merged data would have {0} rows, more than the limit of {1} rows', nrow.toLocaleString(), MAX_ROWS.toLocaleString()) };

  const vars: Variable[] = [...a.vars];
  const cols: Record<string, CellValue[]> = {};
  for (const v of a.vars) {
    const src = a.cols[v.id];
    // 從另一個檔案加入的觀察值：索引鍵欄填入對方的值，其餘為遺漏值
    const other = keys.includes(v.name) ? b.cols[bByName.get(v.name)!.id] : null;
    cols[v.id] = from.map((i, r) => (i !== null ? (src[i] ?? null) : other ? (other[wth[r]!] ?? null) : null));
  }
  for (const o of take) {
    const nv = adopt(o);
    const src = b.cols[o.id];
    vars.push(nv);
    cols[nv.id] = wth.map((j) => (j === null ? null : (src[j] ?? null)));
  }
  return { ds: { vars, cols, nrow }, added: take.map((v) => v.name), skipped, matched, unmatched, appended };
}
