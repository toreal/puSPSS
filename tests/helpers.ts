import { classData, rng, type SampleVar } from '../src/data/sample';
import type { EngineVarMeta, RItem, RPlot3D, RTable, RunResult, SyncPayload } from '../src/engine/types';

export function tables(items: RItem[]): RTable[] {
  const out: RTable[] = [];
  for (const it of items) {
    if (it.type === 'table') out.push(it);
    else if (it.type === 'group') out.push(...tables(it.items));
  }
  return out;
}

export function images(items: RItem[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.type === 'image') out.push(it.svg);
    else if (it.type === 'group') out.push(...images(it.items));
  }
  return out;
}

/** 3D 散佈圖（由前端繪製的互動圖表） */
export function plots3d(items: RItem[]): RPlot3D[] {
  const out: RPlot3D[] = [];
  for (const it of items) {
    if (it.type === 'plot3d') out.push(it);
    else if (it.type === 'group') out.push(...plots3d(it.items));
  }
  return out;
}

export function allTables(res: RunResult): RTable[] {
  if (!res.ok) throw new Error('analysis failed: ' + res.error);
  return tables(res.items);
}

export function table(res: RunResult, name: string): RTable {
  if (!res.ok) throw new Error('analysis failed: ' + res.error);
  const t = tables(res.items).find((x) => x.name === name);
  if (!t) throw new Error(`table ${name} not found; have ${tables(res.items).map((x) => x.name).join(',')}`);
  return t;
}

export function cell(t: RTable, row: number, col: string): number | string | null {
  const i = t.columns.findIndex((c) => c.name === col);
  if (i < 0) throw new Error(`column ${col} not found; have ${t.columns.map((c) => c.name).join(',')}`);
  return t.rows[row][i].v as number | string | null;
}

export function num(t: RTable, row: number, col: string): number {
  const v = cell(t, row, col);
  if (typeof v !== 'number') throw new Error(`cell ${col}[${row}] is not numeric: ${v}`);
  return v;
}

export type TestVar = SampleVar;

export function payload(vars: TestVar[], filter: boolean[] | null = null): SyncPayload {
  const metas: EngineVarMeta[] = vars.map((v, i) => {
    const type = v.type ?? (v.values.some((x) => typeof x === 'string') ? 'text' : 'numeric');
    return {
      id: `c${i}`,
      name: v.name,
      type,
      measure: v.measure ?? (type === 'numeric' ? 'continuous' : 'nominal'),
      label: v.label ?? '',
      valueLabels: v.valueLabels ?? [],
      missing: v.missing ?? [],
    };
  });
  return { changed: vars.map((v, i) => ({ id: `c${i}`, values: v.values })), ids: metas.map((m) => m.id), vars: metas, filter };
}


export { classData, rng };
