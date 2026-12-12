import { compile, type Val } from './expr';
import { isMissing, type CellValue, type Dataset, type RecodeRule, type Transform, type Variable } from './model';
import { tx } from '../i18n';

function rowAccessor(ds: Dataset, cols: Record<string, CellValue[]>) {
  const byName = new Map(ds.vars.map((v) => [v.name, v]));
  return (i: number) => (name: string): Val => {
    const v = byName.get(name);
    if (!v) return null;
    const x = cols[v.id]?.[i] ?? null;
    return isMissing(x, v) ? null : x;
  };
}

function toCell(v: Val): CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  return v;
}

export function matchRule(rule: RecodeRule, x: CellValue, source: Variable): boolean {
  const miss = isMissing(x, source);
  switch (rule.from.kind) {
    case 'missing':
      return miss;
    case 'else':
      return true;
    case 'value':
      return !miss && (x === rule.from.value || String(x) === String(rule.from.value));
    case 'range': {
      if (miss || typeof x !== 'number') return false;
      const { lo, hi } = rule.from;
      return (lo === null || x >= lo) && (hi === null || x <= hi);
    }
  }
}

export function recodeValue(rules: RecodeRule[], x: CellValue, source: Variable): CellValue {
  // 「其他所有值」永遠最後才比對
  const ordered = [...rules.filter((r) => r.from.kind !== 'else'), ...rules.filter((r) => r.from.kind === 'else')];
  for (const r of ordered) {
    if (!matchRule(r, x, source)) continue;
    if (r.toKind === 'copy') return x;
    if (r.toKind === 'missing') return null;
    return r.to as CellValue;
  }
  // 沒有規則符合：遺漏值維持遺漏，其餘保留原值
  return isMissing(x, source) ? null : x;
}

/** 依轉換規則算出整欄的值；失敗時丟出錯誤 */
export function evalTransform(t: Transform, ds: Dataset, cols: Record<string, CellValue[]>, selfName?: string): CellValue[] {
  const n = ds.nrow;
  if (t.kind === 'compute') {
    const names = ds.vars.map((v) => v.name).filter((nm) => nm !== selfName);
    const c = compile(t.expr, names);
    const row = rowAccessor(ds, cols);
    const out: CellValue[] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = toCell(c.eval(row(i)));
    return out;
  }
  const source = ds.vars.find((v) => v.id === t.source);
  if (!source) throw new Error(tx('The source variable no longer exists'));
  const src = cols[source.id] ?? [];
  const out: CellValue[] = new Array(n);
  if (t.kind === 'recode') {
    for (let i = 0; i < n; i++) out[i] = recodeValue(t.rules, src[i] ?? null, source);
    return out;
  }
  for (let i = 0; i < n; i++) {
    const x = src[i] ?? null;
    out[i] = isMissing(x, source) || typeof x !== 'number' ? null : t.min + t.max - x;
  }
  return out;
}

export function evalFilter(expr: string, ds: Dataset): boolean[] {
  const c = compile(expr, ds.vars.map((v) => v.name));
  const row = rowAccessor(ds, ds.cols);
  const out: boolean[] = new Array(ds.nrow);
  for (let i = 0; i < ds.nrow; i++) {
    const v = c.eval(row(i));
    out[i] = v === true || (typeof v === 'number' && v !== 0);
  }
  return out;
}

export function describeTransform(t: Transform, ds: Dataset): string {
  if (t.kind === 'compute') return tx('Compute: {0}', t.expr);
  const src = ds.vars.find((v) => v.id === t.source)?.name ?? tx('(deleted)');
  if (t.kind === 'reverse') return tx('Reverse scoring: {0} − {1}', t.min + t.max, src);
  return tx('Recoded from {0}', src);
}
