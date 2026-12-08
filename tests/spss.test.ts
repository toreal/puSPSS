// SPSS 基準測試：以公開的 hsb2 資料集（200 位高中生）對照 UCLA Statistical Consulting 網頁上刊出的 SPSS 輸出。
// 來源：
//   https://stats.oarc.ucla.edu/spss/output/t-test/
//   https://stats.oarc.ucla.edu/spss/output/regression-analysis/
//   https://stats.oarc.ucla.edu/spss/whatstat/what-statistical-analysis-should-i-usestatistical-analyses-using-spss/
// 驗收標準（規格書）：與 SPSS 基準一致到小數第三位。SPSS 輸出只印到 3 位（部分 4–5 位），
// 所以這裡比較到「SPSS 印出的位數」。
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSIS_BY_ID, build, defaultOptions } from '../src/analyses/defs';
import type { AnalysisOptions } from '../src/analyses/types';
import { buildDataset, parseDelimited } from '../src/data/io';
import type { RTable, RunResult } from '../src/engine/types';
import { NodeWebREngine } from './node-engine';
import { allTables, num, table } from './helpers';

const engine = new NodeWebREngine();

async function run(id: string, slots: AnalysisOptions['slots'], opts: AnalysisOptions['opts'] = {}): Promise<RunResult> {
  const def = ANALYSIS_BY_ID[id];
  const o = defaultOptions(def);
  o.slots = slots;
  Object.assign(o.opts, opts);
  const b = build(def, o);
  if (b.kind !== 'jmv') throw new Error('incomplete');
  return engine.run(b.req);
}

/** 四捨五入到 SPSS 印出的位數後比較 */
const spss = (actual: number, printed: number, digits = 3) => expect(Number(actual.toFixed(digits))).toBe(Number(printed.toFixed(digits)));
const rowOf = (t: RTable, label: string, col = 0) => {
  const i = t.rows.findIndex((r) => r[col].v === label);
  if (i < 0) throw new Error(`row ${label} not found in ${t.name}: ${t.rows.map((r) => r[col].v).join(',')}`);
  return i;
};

beforeAll(async () => {
  await engine.init();
  const text = fs.readFileSync(path.join(__dirname, 'data', 'hsb2.csv'), 'utf8');
  const { ds } = buildDataset(parseDelimited(text, ','), true);
  expect(ds.nrow).toBe(200);
  const vars = ds.vars.map((v) => ({ id: v.id, name: v.name, type: v.type, measure: v.measure, label: '', valueLabels: [], missing: [] }));
  await engine.sync({ changed: ds.vars.map((v) => ({ id: v.id, values: ds.cols[v.id] })), ids: vars.map((v) => v.id), vars, filter: null });
});
afterAll(() => engine.close());

describe('SPSS 基準：hsb2', () => {
  it('單一樣本 T 檢定（write，檢定值 50）：t = 4.140, df = 199, M = 52.775, SD = 9.47859, SE = .67024', async () => {
    const res = await run('ttestOneS', { vars: ['write'] }, { testValue: 50 });
    const t = table(res, 'ttest');
    spss(num(t, 0, 'stat[stud]'), 4.14);
    expect(num(t, 0, 'df[stud]')).toBe(199);
    spss(num(t, 0, 'md[stud]'), 2.775);
    const d = table(res, 'descriptives');
    spss(num(d, 0, 'mean'), 52.775);
    spss(num(d, 0, 'sd'), 9.47859, 5);
    spss(num(d, 0, 'se'), 0.67024, 5);
  });

  it('成對樣本 T 檢定（write – read）：平均差 .545, SE = .62838, t = 0.8673, df = 199, p = .3868', async () => {
    const t = table(await run('ttestPS', { pairs: [{ i1: 'write', i2: 'read' }] }), 'ttest');
    spss(num(t, 0, 'md[stud]'), 0.545);
    spss(num(t, 0, 'sed[stud]'), 0.62838, 5);
    spss(num(t, 0, 'stat[stud]'), 0.8673, 4);
    expect(num(t, 0, 'df[stud]')).toBe(199);
    spss(num(t, 0, 'p[stud]'), 0.3868, 4);
  });

  it('獨立樣本 T 檢定（write by female）：t(198) = -3.7341, p = .0002, 平均差 -4.86995, SE 1.30419；不假設變異數相等 t = -3.656, SE 1.33189', async () => {
    const res = await run('ttestIS', { vars: ['write'], group: ['female'] });
    const t = table(res, 'ttest');
    spss(num(t, 0, 'stat[stud]'), -3.7341, 4);
    expect(num(t, 0, 'df[stud]')).toBe(198);
    spss(num(t, 0, 'p[stud]'), 0.0002, 4);
    spss(num(t, 0, 'md[stud]'), -4.86995, 5);
    spss(num(t, 0, 'sed[stud]'), 1.30419, 5);
    spss(num(t, 0, 'stat[welc]'), -3.656);
    spss(num(t, 0, 'sed[welc]'), 1.33189, 5);
    const d = table(res, 'desc');
    expect([num(d, 0, 'num[1]'), num(d, 0, 'num[2]')]).toEqual([91, 109]);
  });

  it('Mann-Whitney U（write by female）：p = .001', async () => {
    const t = table(await run('ttestIS', { vars: ['write'], group: ['female'] }, { mann: true }), 'ttest');
    spss(num(t, 0, 'p[mann]'), 0.001);
  });

  it('相關：r(read, write) = .597；r(female, write) = .256', async () => {
    const t = table(await run('corrMatrix', { vars: ['read', 'write', 'female'] }), 'matrix');
    spss(num(t, 1, 'read[r]'), 0.597);
    spss(num(t, 2, 'write[r]'), 0.256);
  });

  it('線性迴歸（science ~ math + female + socst + read）：R² = .489, 調整後 .479, F = 46.69；B = 12.325, .389, -2.010, .050, .335', async () => {
    const res = await run('linReg', { dep: ['science'], covs: ['math', 'female', 'socst', 'read'], factors: [], covs2: [], factors2: [] });
    const fit = table(res, 'modelFit');
    spss(num(fit, 0, 'r2'), 0.489);
    spss(num(fit, 0, 'r2Adj'), 0.479);
    spss(num(fit, 0, 'f'), 46.69, 2);
    expect([num(fit, 0, 'df1'), num(fit, 0, 'df2')]).toEqual([4, 195]);
    const c = table(res, 'coef');
    spss(num(c, rowOf(c, 'Intercept'), 'est'), 12.325);
    spss(num(c, rowOf(c, 'math'), 'est'), 0.389);
    spss(num(c, rowOf(c, 'female'), 'est'), -2.01);
    spss(num(c, rowOf(c, 'female'), 'est'), -2.009765, 6);
    spss(num(c, rowOf(c, 'socst'), 'est'), 0.05);
    spss(num(c, rowOf(c, 'read'), 'est'), 0.335);
    spss(num(c, rowOf(c, 'female'), 'p'), 0.051);
  });

  it('二元 Logistic 迴歸（female ~ read）：Wald = .562, p = .453', async () => {
    const c = table(await run('logRegBin', { dep: ['female'], covs: ['read'], factors: [], covs2: [], factors2: [] }), 'coef');
    const i = rowOf(c, 'read');
    spss(num(c, i, 'z') ** 2, 0.562);
    spss(num(c, i, 'p'), 0.453);
  });

  it('卡方獨立性檢定：schtyp × female χ²(1) = 0.047, p = .828；female × ses χ²(2) = 4.577, p = .101', async () => {
    let t = table(await run('contTables', { rows: ['schtyp'], cols: ['female'], layers: [] }), 'chiSq');
    spss(num(t, 0, 'value[chiSq]'), 0.047);
    expect(num(t, 0, 'df[chiSq]')).toBe(1);
    spss(num(t, 0, 'p[chiSq]'), 0.828);
    t = table(await run('contTables', { rows: ['female'], cols: ['ses'], layers: [] }), 'chiSq');
    spss(num(t, 0, 'value[chiSq]'), 4.577);
    expect(num(t, 0, 'df[chiSq]')).toBe(2);
    spss(num(t, 0, 'p[chiSq]'), 0.101);
  });

  it('卡方適合度檢定（race，期望比例 10:10:10:70）：χ²(3) = 5.029, p = .170', async () => {
    const t = table(await run('propTestN', { var: ['race'] }, { ratio: '10,10,10,70' }), 'tests');
    spss(num(t, 0, 'chi'), 5.029);
    expect(num(t, 0, 'df')).toBe(3);
    spss(num(t, 0, 'p'), 0.17);
  });

  it('多因子變異數分析（write by female ses，型 III）：female F = 16.595, ses F = 6.611, 交互作用 F = 0.133, p = .875；整體模型 F = 5.666', async () => {
    const res = await run('anova', { dep: ['write'], factors: ['female', 'ses'], covs: [] }, { modelTest: true });
    const t = table(res, 'main');
    spss(num(t, rowOf(t, 'female'), 'F'), 16.595);
    spss(num(t, rowOf(t, 'ses'), 'F'), 6.611);
    spss(num(t, rowOf(t, 'female:ses'), 'F'), 0.133);
    spss(num(t, rowOf(t, 'female:ses'), 'p'), 0.875);
    spss(num(t, rowOf(t, 'Overall model'), 'F'), 5.666);
  });

  it('共變數分析（write with read by prog）：prog F = 5.867, p = .003', async () => {
    const t = table(await run('anova', { dep: ['write'], factors: ['prog'], covs: ['read'] }), 'main');
    spss(num(t, rowOf(t, 'prog'), 'F'), 5.867);
    spss(num(t, rowOf(t, 'prog'), 'p'), 0.003);
  });

  it('Friedman 檢定（read write math）：χ² = 0.645, p = .724', async () => {
    const t = allTables(await run('anovaRMNP', { measures: ['read', 'write', 'math'] }))[0];
    spss(num(t, 0, 'stat'), 0.645);
    spss(num(t, 0, 'p'), 0.724);
  });

  it('二項式檢定（female，檢定比例 .5）：p = .229', async () => {
    const t = allTables(await run('propTest2', { vars: ['female'] }))[0];
    spss(num(t, 0, 'p'), 0.229);
  });
});
