// 分析定義共用的欄位型別、選項產生器與組裝函數。
import type { ChartSpec, Role } from '../../engine/types';
import type { AnalysisDef, AnalysisOptions, Built, OptionDef, SlotDef } from '../types';
import { tx } from '../../i18n';

export const NUM: Pick<SlotDef, 'accepts' | 'numericOnly' | 'role'> = {
  accepts: ['continuous', 'ordinal'],
  numericOnly: true,
  role: 'numeric',
};
export const FAC: Pick<SlotDef, 'accepts' | 'role'> = { accepts: ['nominal', 'ordinal'], role: 'factor' };
export const ALL: SlotDef['accepts'] = ['nominal', 'ordinal', 'continuous'];
export const q = (name: string) => JSON.stringify(name);

export const b = (name: string, label: string, def: boolean, group: string, enabledIf?: string): OptionDef => ({
  name,
  type: 'bool',
  label,
  default: def,
  group,
  enabledIf,
});
export const ciWidth = (group: string, name = 'ciWidth', enabledIf = 'ci'): OptionDef => ({
  name,
  type: 'number',
  label: 'Confidence level (%)',
  default: 95,
  min: 50,
  max: 99.9,
  step: 1,
  group,
  enabledIf,
});

export function vars(o: AnalysisOptions, slot: string): string[] {
  const v = o.slots[slot];
  return Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : [];
}

export function need(cond: boolean, message: string): Built | null {
  return cond ? null : { kind: 'incomplete', message };
}

/** 預設組裝：slot 與 option 名稱直接對應 jmv 參數 */
export function defaultBuild(def: AnalysisDef, o: AnalysisOptions, extra: Record<string, unknown> = {}, skip: string[] = []): Built {
  const args: Record<string, unknown> = {};
  const roles: Record<string, Role> = {};
  for (const s of def.slots) {
    if (skip.includes(s.name)) continue;
    const vs = vars(o, s.name);
    const min = s.optional ? 0 : (s.min ?? 1);
    if (vs.length < min) {
      return { kind: 'incomplete', message: min > 1 ? tx('“{0}” requires at least {1} variables', tx(s.label), min) : tx('Specify “{0}”', tx(s.label)) };
    }
    for (const v of vs) roles[v] = s.role;
    if (vs.length === 0) continue;
    args[s.name] = s.multiple ? vs : vs[0];
  }
  for (const od of def.options) {
    if (skip.includes(od.name)) continue;
    args[od.name] = o.opts[od.name] ?? od.default;
  }
  Object.assign(args, extra);
  return { kind: 'jmv', req: { fn: def.fn!, args, roles, ...(def.pkg ? { pkg: def.pkg } : {}) } };
}

export function blocks(o: AnalysisOptions): { blocks: string[][]; covs: string[]; factors: string[] } {
  const c1 = vars(o, 'covs');
  const f1 = vars(o, 'factors');
  const c2 = vars(o, 'covs2').filter((v) => !c1.includes(v));
  const f2 = vars(o, 'factors2').filter((v) => !f1.includes(v));
  const bl = [[...c1, ...f1]];
  if (c2.length + f2.length > 0) bl.push([...c2, ...f2]);
  return { blocks: bl, covs: [...c1, ...c2], factors: [...f1, ...f2] };
}

export function buildLogistic(def: AnalysisDef, o: AnalysisOptions, fn: string): Built {
  const dep = vars(o, 'dep');
  const bl = blocks(o);
  const bad = need(dep.length === 1, tx('Specify the “Dependent variable”')) ?? need(bl.covs.length + bl.factors.length > 0, tx('Specify at least one independent variable'));
  if (bad) return bad;
  const roles: Record<string, Role> = { [dep[0]]: 'factor' };
  bl.covs.forEach((v) => (roles[v] = 'numeric'));
  bl.factors.forEach((v) => (roles[v] = 'factor'));
  const args: Record<string, unknown> = { dep: dep[0], blocks: bl.blocks };
  if (fn !== 'logRegOrd') args.emmPlots = false;
  if (bl.covs.length) args.covs = bl.covs;
  if (bl.factors.length) args.factors = bl.factors;
  for (const od of def.options) args[od.name] = o.opts[od.name] ?? od.default;
  return { kind: 'jmv', req: { fn, args, roles } };
}

export const HYP_IS = [
  { value: 'different', label: 'Group 1 ≠ Group 2 (two-tailed)' },
  { value: 'oneGreater', label: 'Group 1 > Group 2' },
  { value: 'twoGreater', label: 'Group 1 < Group 2' },
];
export const HYP_PS = [
  { value: 'different', label: 'Measure 1 ≠ Measure 2 (two-tailed)' },
  { value: 'oneGreater', label: 'Measure 1 > Measure 2' },
  { value: 'twoGreater', label: 'Measure 1 < Measure 2' },
];

export const ROTATIONS = [
  { value: 'none', label: 'No rotation' },
  { value: 'varimax', label: 'Varimax' },
  { value: 'quartimax', label: 'Quartimax' },
  { value: 'promax', label: 'Promax (oblique)' },
  { value: 'oblimin', label: 'Oblimin (oblique)' },
  { value: 'simplimax', label: 'Simplimax' },
];

export const N_FACTOR = [
  { value: 'parallel', label: 'Parallel analysis' },
  { value: 'eigen', label: 'Eigenvalues above threshold' },
  { value: 'fixed', label: 'Fixed number' },
];

export const blockSlots: SlotDef[] = [
  { name: 'covs', label: 'Independent variables (continuous) — Block 1', multiple: true, ...NUM, optional: true },
  { name: 'factors', label: 'Independent variables (categorical) — Block 1', multiple: true, ...FAC, optional: true },
  { name: 'covs2', label: 'Independent variables (continuous) — Block 2', multiple: true, ...NUM, optional: true, hint: 'Hierarchical regression: variables entered in the second step' },
  { name: 'factors2', label: 'Independent variables (categorical) — Block 2', multiple: true, ...FAC, optional: true },
];

/** 把 JS 的值寫成 R 語法 */
export function rValue(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) {
    if (v.every((e) => typeof e === 'string' || typeof e === 'number' || typeof e === 'boolean')) {
      return v.length === 1 ? rValue(v[0]) : `c(${v.map(rValue).join(', ')})`;
    }
    return `list(${v.map((e) => (Array.isArray(e) && e.length === 1 ? `c(${rValue(e[0])})` : rValue(e))).join(', ')})`;
  }
  if (typeof v === 'object') {
    return `list(${Object.entries(v as Record<string, unknown>)
      .map(([k, e]) => `${k} = ${rValue(e)}`)
      .join(', ')})`;
  }
  return 'NULL';
}

/** 圖表的標題與座標軸標籤（空白表示自動） */
export function chartText(o: AnalysisOptions): Pick<ChartSpec, 'title' | 'xlab' | 'ylab'> {
  const txt = (k: string) => {
    const t = String(o.opts[k] ?? '').trim();
    return t || undefined;
  };
  return { title: txt('title'), xlab: txt('xlab'), ylab: txt('ylab') };
}
