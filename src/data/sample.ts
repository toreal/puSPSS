// 範例資料：模擬一份班級問卷（含中文變數名稱、值標籤、遺漏值代碼），供示範與自動化測試使用。
import type { CellValue } from '../engine/types';
import { newId, type Dataset, type Measure, type ValueLabel, type VarType, type Variable } from './model';

export interface SampleVar {
  name: string;
  values: CellValue[];
  measure?: Measure;
  type?: VarType;
  label?: string;
  valueLabels?: ValueLabel[];
  missing?: (number | string)[];
}

/** 可重現的亂數 (mulberry32) */
export function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return { u, normal, int: (lo: number, hi: number) => lo + Math.floor(u() * (hi - lo + 1)) };
}

/** 模擬一份班級問卷資料：含中文變數名稱、值標籤、遺漏值代碼 */
export function classData(n = 120, seed = 7): SampleVar[] {
  const r = rng(seed);
  const gender: number[] = [], region: string[] = [], grade: number[] = [], pass: number[] = [];
  const mid: (number | null)[] = [], fin: (number | null)[] = [], hours: number[] = [];
  const t1: number[] = [], t2: number[] = [], t3: number[] = [];
  const q: number[][] = [[], [], [], [], [], []];
  for (let i = 0; i < n; i++) {
    const g = r.int(1, 2);
    gender.push(g);
    region.push(['北部', '中部', '南部'][r.int(0, 2)]);
    grade.push(r.int(1, 4));
    const ability = r.normal();
    const h = Math.max(0, Math.round((6 + 2 * ability + 2 * r.normal()) * 10) / 10);
    hours.push(h);
    const m = Math.round(65 + 8 * ability + 6 * r.normal() + (g === 2 ? 3 : 0));
    const f = Math.round(60 + 7 * ability + 1.2 * h + 6 * r.normal());
    mid.push(i % 17 === 5 ? null : m);
    fin.push(i % 23 === 7 ? 999 : f);
    pass.push(f >= 68 ? 1 : 0);
    t1.push(Math.round(50 + 10 * ability + 5 * r.normal()));
    t2.push(Math.round(54 + 10 * ability + 5 * r.normal()));
    t3.push(Math.round(57 + 10 * ability + 6 * r.normal()));
    const f1 = r.normal(), f2 = r.normal();
    for (let k = 0; k < 6; k++) {
      const latent = k < 3 ? f1 : f2;
      let s = Math.round(3 + 0.9 * latent + 0.7 * r.normal());
      s = Math.min(5, Math.max(1, s));
      q[k].push(k === 2 ? 6 - s : s); // q3 為反向題
    }
  }
  const likert = [1, 2, 3, 4, 5].map((v) => ({ value: v, label: ['非常不同意', '不同意', '普通', '同意', '非常同意'][v - 1] }));
  return [
    { name: '性別', values: gender, measure: 'nominal', valueLabels: [{ value: 1, label: '男' }, { value: 2, label: '女' }] },
    { name: '地區', values: region },
    { name: '年級', values: grade, measure: 'ordinal' },
    { name: '及格', values: pass, measure: 'nominal', valueLabels: [{ value: 0, label: '不及格' }, { value: 1, label: '及格' }] },
    { name: '期中考', values: mid, label: '期中考成績' },
    { name: '期末考', values: fin, label: '期末考成績', missing: [999] },
    { name: '讀書時數', values: hours },
    { name: '前測', values: t1 },
    { name: '後測', values: t2 },
    { name: '追蹤', values: t3 },
    ...q.map((vals, k) => ({ name: `q${k + 1}`, values: vals, measure: 'ordinal' as const, valueLabels: likert })),
  ];
}

export function sampleDataset(): Dataset {
  const vars: Variable[] = [];
  const cols: Record<string, CellValue[]> = {};
  for (const sv of classData()) {
    const type: VarType = sv.type ?? (sv.values.some((x) => typeof x === 'string') ? 'text' : 'numeric');
    const id = newId();
    const decimals = sv.values.some((x) => typeof x === 'number' && !Number.isInteger(x)) ? 1 : 0;
    vars.push({ id, name: sv.name, type, measure: sv.measure ?? (type === 'numeric' ? 'continuous' : 'nominal'), label: sv.label ?? '', valueLabels: sv.valueLabels ?? [], missing: sv.missing ?? [], decimals });
    cols[id] = sv.values;
  }
  return { vars, cols, nrow: vars.length ? cols[vars[0].id].length : 0 };
}
