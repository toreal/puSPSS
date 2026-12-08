// 驗證測試：分析結果須與基準值一致。
// 基準有兩種：(1) 教科書／R 文件中廣為引用的範例數值（sleep、PlantGrowth、mtcars）；
// (2) 在同一個 R 工作階段以 R 內建函數（t.test、aov、cor.test、chisq.test、glm…）另行計算的結果，
//     這是獨立於 jmv 的實作，用來交叉驗證「介面 -> jmv -> 結果表」整條路徑。
// 每次程式變更與每次升級 R 或 jmv 版本時重跑。SPSS 基準見 docs/差異清單.md。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSIS_BY_ID, build, defaultOptions } from '../src/analyses/defs';
import { friendlyError } from '../src/analyses/errors';
import type { AnalysisOptions } from '../src/analyses/types';
import { datasetFromSav } from '../src/data/io';
import { writeSavMeasures } from '../src/data/sav';
import type { CellValue, EngineVarMeta, RunResult } from '../src/engine/types';
import { hasTranslation } from '../src/results/i18n';
import { NodeWebREngine } from './node-engine';
import { allTables, cell, classData, images, num, payload, table, tables, type TestVar } from './helpers';

const engine = new NodeWebREngine();
const TOL = 5; // 小數位數：toBeCloseTo(x, 5) 表示誤差小於 5e-6

async function run(id: string, slots: AnalysisOptions['slots'], opts: AnalysisOptions['opts'] = {}): Promise<RunResult> {
  const def = ANALYSIS_BY_ID[id];
  const o = defaultOptions(def);
  o.slots = slots;
  Object.assign(o.opts, opts);
  const b = build(def, o);
  if (b.kind === 'incomplete') throw new Error(b.message);
  return b.kind === 'jmv' ? engine.run(b.req) : engine.chart(b.spec);
}

/** 把 R 內建資料集載入成測試資料（經過與瀏覽器相同的同步路徑） */
async function loadR(name: string, measures: Record<string, EngineVarMeta['measure']> = {}) {
  const json = await engine.evalString(`as.character(jsonlite::toJSON(lapply(as.list(datasets::${name}), function(x) if (is.factor(x)) as.character(x) else x), digits = NA))`);
  const cols = JSON.parse(json) as Record<string, CellValue[]>;
  const vars: TestVar[] = Object.entries(cols).map(([k, values]) => ({ name: k, values, measure: measures[k] }));
  await engine.sync(payload(vars));
}

const R = (code: string) => engine.evalNumbers(code);

beforeAll(async () => {
  await engine.init();
});
afterAll(() => engine.close());

describe('教科書範例：sleep 資料（Student, 1908）', () => {
  beforeAll(() => loadR('sleep', { group: 'nominal', ID: 'nominal' }));

  it('獨立樣本 t 檢定：t(18) = -1.8608, p = .07919；Welch df = 17.776, p = .07939', async () => {
    const t = table(await run('ttestIS', { vars: ['extra'], group: ['group'] }), 'ttest');
    expect(num(t, 0, 'stat[stud]')).toBeCloseTo(-1.8608, 4);
    expect(num(t, 0, 'df[stud]')).toBe(18);
    expect(num(t, 0, 'p[stud]')).toBeCloseTo(0.07919, 5);
    expect(num(t, 0, 'stat[welc]')).toBeCloseTo(-1.8608, 4);
    expect(num(t, 0, 'df[welc]')).toBeCloseTo(17.776, 3);
    expect(num(t, 0, 'p[welc]')).toBeCloseTo(0.07939, 5);
    expect(num(t, 0, 'md[stud]')).toBeCloseTo(-1.58, 10);
    // Cohen's d = 平均差 / 合併標準差
    const [d] = await R(`with(datasets::sleep, { a <- extra[group == 1]; b <- extra[group == 2]; (mean(a) - mean(b)) / sqrt((var(a) + var(b)) / 2) })`);
    expect(num(t, 0, 'es[stud]')).toBeCloseTo(d, TOL);
  });

  it('單一樣本 t 檢定與 R 的 t.test 一致', async () => {
    const t = table(await run('ttestOneS', { vars: ['extra'] }, { testValue: 1 }), 'ttest');
    const [stat, df, p, lo, hi] = await R(`with(t.test(datasets::sleep$extra, mu = 1), c(statistic, parameter, p.value, conf.int - 1))`);
    expect(num(t, 0, 'stat[stud]')).toBeCloseTo(stat, TOL);
    expect(num(t, 0, 'df[stud]')).toBe(df);
    expect(num(t, 0, 'p[stud]')).toBeCloseTo(p, TOL);
    expect(num(t, 0, 'cil[stud]')).toBeCloseTo(lo, TOL);
    expect(num(t, 0, 'ciu[stud]')).toBeCloseTo(hi, TOL);
  });

  it('描述性統計與 R 內建函數一致', async () => {
    const t = table(await run('descriptives', { vars: ['extra'], splitBy: [] }, { skew: true, kurt: true, sw: true, variance: true, se: true }), 'descriptives');
    const [m, md, sd, v, se, w, pw] = await R(`with(datasets::sleep, c(mean(extra), median(extra), sd(extra), var(extra), sd(extra) / sqrt(20), shapiro.test(extra)$statistic, shapiro.test(extra)$p.value))`);
    expect(num(t, 0, 'extra[n]')).toBe(20);
    expect(num(t, 0, 'extra[mean]')).toBeCloseTo(m, TOL);
    expect(num(t, 0, 'extra[mean]')).toBeCloseTo(1.54, 10);
    expect(num(t, 0, 'extra[median]')).toBeCloseTo(md, TOL);
    expect(num(t, 0, 'extra[sd]')).toBeCloseTo(sd, TOL);
    expect(num(t, 0, 'extra[variance]')).toBeCloseTo(v, TOL);
    expect(num(t, 0, 'extra[se]')).toBeCloseTo(se, TOL);
    expect(num(t, 0, 'extra[sww]')).toBeCloseTo(w, TOL);
    expect(num(t, 0, 'extra[sw]')).toBeCloseTo(pw, TOL);
  });
});

describe('教科書範例：成對樣本（sleep 寬格式）', () => {
  beforeAll(async () => {
    const [...x] = await R(`datasets::sleep$extra`);
    await engine.sync(payload([{ name: 'drug1', values: x.slice(0, 10) }, { name: 'drug2', values: x.slice(10) }]));
  });
  it('成對樣本 t 檢定：t(9) = -4.0621, p = .002833', async () => {
    const t = table(await run('ttestPS', { pairs: [{ i1: 'drug1', i2: 'drug2' }] }), 'ttest');
    expect(num(t, 0, 'stat[stud]')).toBeCloseTo(-4.0621, 4);
    expect(num(t, 0, 'df[stud]')).toBe(9);
    expect(num(t, 0, 'p[stud]')).toBeCloseTo(0.002833, 6);
    expect(num(t, 0, 'md[stud]')).toBeCloseTo(-1.58, 10);
  });
  it('Wilcoxon 符號等級檢定與 R 一致（jmv 採常態近似加連續性校正）', async () => {
    const t = table(await run('ttestPS', { pairs: [{ i1: 'drug1', i2: 'drug2' }] }, { wilcoxon: true }), 'ttest');
    const [p] = await R(`suppressWarnings(with(datasets::sleep, wilcox.test(extra[group == 1], extra[group == 2], paired = TRUE, exact = FALSE, correct = TRUE)$p.value))`);
    expect(num(t, 0, 'p[wilc]')).toBeCloseTo(p, TOL);
  });
});

describe('教科書範例：PlantGrowth', () => {
  beforeAll(() => loadR('PlantGrowth'));
  it("單因子變異數分析：F(2, 27) = 4.846, p = .01591；Welch 與 oneway.test 一致", async () => {
    const res = await run('anovaOneW', { deps: ['weight'], group: ['group'] }, { phMethod: 'tukey' });
    const t = table(res, 'anova');
    expect(num(t, 0, 'F[fisher]')).toBeCloseTo(4.846, 3);
    expect(num(t, 0, 'df1[fisher]')).toBe(2);
    expect(num(t, 0, 'df2[fisher]')).toBe(27);
    expect(num(t, 0, 'p[fisher]')).toBeCloseTo(0.01591, 5);
    const [fw, df2w, pw] = await R(`with(oneway.test(weight ~ group, datasets::PlantGrowth), c(statistic, parameter[2], p.value))`);
    expect(num(t, 0, 'F[welch]')).toBeCloseTo(fw, TOL);
    expect(num(t, 0, 'df2[welch]')).toBeCloseTo(df2w, TOL);
    expect(num(t, 0, 'p[welch]')).toBeCloseTo(pw, TOL);
    // Tukey 事後比較：與 TukeyHSD 的校正後 p 值一致
    const ph = allTables(res).find((x) => x.columns.some((c) => c.name === 'trt2[p]'))!;
    const tukey = await R(`TukeyHSD(aov(weight ~ group, datasets::PlantGrowth))$group[, 'p adj']`); // trt1-ctrl, trt2-ctrl, trt2-trt1
    expect(num(ph, 0, 'trt1[p]')).toBeCloseTo(tukey[0], 4);
    expect(num(ph, 0, 'trt2[p]')).toBeCloseTo(tukey[1], 4);
    expect(num(ph, 1, 'trt2[p]')).toBeCloseTo(tukey[2], 4);
    const d = table(res, 'desc');
    expect(num(d, 0, 'mean')).toBeCloseTo(5.032, 10);
    const eq = table(res, 'eqv');
    expect(num(eq, 0, 'F')).toBeGreaterThan(0);
  });
  it('卡方適合度檢定與 chisq.test 一致（含自訂期望比例）', async () => {
    let t = table(await run('propTestN', { var: ['group'] }), 'tests');
    expect(num(t, 0, 'chi')).toBeCloseTo(0, 10);
    t = table(await run('propTestN', { var: ['group'] }, { ratio: '1,1,2' }), 'tests');
    const [chi, df, p] = await R(`with(chisq.test(table(datasets::PlantGrowth$group), p = c(1, 1, 2) / 4), c(statistic, parameter, p.value))`);
    expect(num(t, 0, 'chi')).toBeCloseTo(chi, TOL);
    expect(num(t, 0, 'df')).toBe(df);
    expect(num(t, 0, 'p')).toBeCloseTo(p, TOL);
  });
});

describe('教科書範例：mtcars', () => {
  beforeAll(() => loadR('mtcars', { am: 'nominal', cyl: 'nominal', vs: 'nominal', gear: 'ordinal', mpg: 'continuous', wt: 'continuous', hp: 'continuous', disp: 'continuous', drat: 'continuous', qsec: 'continuous', carb: 'ordinal' }));

  it('Pearson 相關：r(mpg, wt) = -.8677, p = 1.294e-10；Spearman、Kendall 與 cor.test 一致', async () => {
    const t = table(await run('corrMatrix', { vars: ['mpg', 'wt'] }, { spearman: true, kendall: true, ci: true }), 'matrix');
    expect(num(t, 1, 'mpg[r]')).toBeCloseTo(-0.8677, 4);
    expect(num(t, 1, 'mpg[rp]')).toBeCloseTo(1.294e-10, 12);
    expect(num(t, 1, 'mpg[n]')).toBe(32);
    const [rho, pRho, tau, pTau, lo, hi] = await R(`suppressWarnings(with(datasets::mtcars, c(cor.test(mpg, wt, method = 'spearman')[c('estimate', 'p.value')], cor.test(mpg, wt, method = 'kendall')[c('estimate', 'p.value')], cor.test(mpg, wt)$conf.int)))`);
    expect(num(t, 1, 'mpg[rho]')).toBeCloseTo(rho, TOL);
    expect(num(t, 1, 'mpg[rhop]')).toBeCloseTo(pRho, TOL);
    expect(num(t, 1, 'mpg[tau]')).toBeCloseTo(tau, TOL);
    expect(num(t, 1, 'mpg[taup]')).toBeCloseTo(pTau, TOL);
    expect(num(t, 1, 'mpg[rciu]')).toBeCloseTo(hi, TOL);
    expect(num(t, 1, 'mpg[rcil]')).toBeCloseTo(lo, TOL);
  });

  it('線性迴歸：mpg ~ wt，截距 37.2851、斜率 -5.3445、R² = .7528；階層迴歸、VIF 與 lm 一致', async () => {
    let res = await run('linReg', { dep: ['mpg'], covs: ['wt'], factors: [], covs2: [], factors2: [] }, { ci: true });
    let coef = table(res, 'coef');
    expect(num(coef, 0, 'est')).toBeCloseTo(37.2851, 4);
    expect(num(coef, 1, 'est')).toBeCloseTo(-5.3445, 4);
    expect(num(table(res, 'modelFit'), 0, 'r2')).toBeCloseTo(0.7528, 4);
    const [beta] = await R(`coef(lm(scale(mpg) ~ scale(wt), datasets::mtcars))[2]`);
    expect(num(coef, 1, 'stdEst')).toBeCloseTo(beta, TOL);

    res = await run('linReg', { dep: ['mpg'], covs: ['wt'], factors: ['am'], covs2: ['hp'], factors2: [] }, { collin: true, durbin: true });
    const fit = table(res, 'modelFit');
    const [r2a, r2b, adj, f, p] = await R(`with(list(a = summary(lm(mpg ~ wt + factor(am), datasets::mtcars)), b = summary(lm(mpg ~ wt + factor(am) + hp, datasets::mtcars))), c(a$r.squared, b$r.squared, b$adj.r.squared, b$fstatistic[1], pf(b$fstatistic[1], b$fstatistic[2], b$fstatistic[3], lower.tail = FALSE)))`);
    expect(num(fit, 0, 'r2')).toBeCloseTo(r2a, TOL);
    expect(num(fit, 1, 'r2')).toBeCloseTo(r2b, TOL);
    expect(num(fit, 1, 'r2Adj')).toBeCloseTo(adj, TOL);
    expect(num(fit, 1, 'f')).toBeCloseTo(f, 4);
    expect(num(fit, 1, 'p')).toBeCloseTo(p, TOL);
    const coefs = allTables(res).filter((x) => x.name === 'coef');
    expect(coefs.length).toBe(2);
    const b = await R(`coef(lm(mpg ~ wt + factor(am) + hp, datasets::mtcars))[c('(Intercept)', 'wt', 'hp')]`);
    const row = (term: string) => coefs[1].rows.findIndex((r) => r[0].v === term);
    expect(num(coefs[1], row('Intercept'), 'est')).toBeCloseTo(b[0], TOL);
    expect(num(coefs[1], row('wt'), 'est')).toBeCloseTo(b[1], TOL);
    expect(num(coefs[1], row('hp'), 'est')).toBeCloseTo(b[2], TOL);
    const collin = allTables(res).filter((x) => x.name === 'collin')[1];
    const [vifWt] = await R(`1 / (1 - summary(lm(wt ~ factor(am) + hp, datasets::mtcars))$r.squared)`);
    expect(num(collin, collin.rows.findIndex((r) => r[0].v === 'wt'), 'vif')).toBeCloseTo(vifWt, TOL);
  });

  it('二元邏輯斯迴歸與 glm 一致（係數、勝算比、離差、AIC）', async () => {
    const res = await run('logRegBin', { dep: ['am'], covs: ['wt'], factors: [], covs2: [], factors2: [] });
    const [b0, b1, dev, aic] = await R(`with(list(m = glm(am ~ wt, binomial, datasets::mtcars)), c(coef(m), deviance(m), AIC(m)))`);
    const coef = table(res, 'coef');
    expect(num(coef, 0, 'est')).toBeCloseTo(b0, 4);
    expect(num(coef, 1, 'est')).toBeCloseTo(b1, 4);
    expect(num(coef, 1, 'odds')).toBeCloseTo(Math.exp(b1), 4);
    const fit = table(res, 'modelFit');
    expect(num(fit, 0, 'dev')).toBeCloseTo(dev, 4);
    expect(num(fit, 0, 'aic')).toBeCloseTo(aic, 4);
  });

  it('卡方獨立性檢定與 chisq.test、fisher.test 一致', async () => {
    const res = await run('contTables', { rows: ['am'], cols: ['cyl'], layers: [] }, { fisher: true, exp: true });
    const t = table(res, 'chiSq');
    const [chi, df, p, pf, v] = await R(`suppressWarnings(with(datasets::mtcars, { x <- chisq.test(table(am, cyl)); c(x$statistic, x$parameter, x$p.value, fisher.test(table(am, cyl))$p.value, sqrt(x$statistic / (32 * 1))) }))`);
    expect(num(t, 0, 'value[chiSq]')).toBeCloseTo(chi, TOL);
    expect(num(t, 0, 'df[chiSq]')).toBe(df);
    expect(num(t, 0, 'p[chiSq]')).toBeCloseTo(p, TOL);
    expect(num(t, 0, 'p[fisher]')).toBeCloseTo(pf, TOL);
    expect(num(table(res, 'nom'), 0, 'v[cra]')).toBeCloseTo(v, TOL);
  });

  it('多因子變異數分析：型 I 平方和與 aov 一致；ANCOVA 與 lm 一致', async () => {
    let t = table(await run('anova', { dep: ['mpg'], factors: ['am', 'vs'], covs: [] }, { ss: '1' }), 'main');
    const a = await R(`summary(aov(mpg ~ factor(am) * factor(vs), datasets::mtcars))[[1]][['F value']][1:3]`);
    const row = (name: string) => t.rows.findIndex((r) => r[0].v === name);
    expect(num(t, row('am'), 'F')).toBeCloseTo(a[0], 4);
    expect(num(t, row('vs'), 'F')).toBeCloseTo(a[1], 4);
    expect(num(t, row('am:vs'), 'F')).toBeCloseTo(a[2], 4);
    t = table(await run('anova', { dep: ['mpg'], factors: ['am'], covs: ['wt'] }, { ss: '3' }), 'main');
    // 只有一個因子加一個共變數、無交互作用時，型 III 的 F 等於係數 t 值的平方
    const tt = await R(`summary(lm(mpg ~ factor(am) + wt, datasets::mtcars))$coefficients[2:3, 't value']^2`);
    expect(num(t, t.rows.findIndex((r) => r[0].v === 'am'), 'F')).toBeCloseTo(tt[0], 4);
    expect(num(t, t.rows.findIndex((r) => r[0].v === 'wt'), 'F')).toBeCloseTo(tt[1], 4);
  });

  it("信度分析：Cronbach's α 與公式計算一致", async () => {
    const res = await run('reliability', { vars: ['mpg', 'drat', 'qsec'], revItems: [] });
    const [alpha] = await R(`with(list(x = datasets::mtcars[, c('mpg', 'drat', 'qsec')]), 3 / 2 * (1 - sum(apply(x, 2, var)) / var(rowSums(x))))`);
    expect(num(table(res, 'scale'), 0, 'alpha')).toBeCloseTo(alpha, TOL);
  });

  it('主成分分析：特徵值與相關矩陣的 eigen 一致；KMO、Bartlett 有輸出', async () => {
    const res = await run('pca', { vars: ['mpg', 'disp', 'hp', 'drat', 'wt', 'qsec'] }, { eigen: true });
    const ev = await R(`eigen(cor(datasets::mtcars[, c('mpg', 'disp', 'hp', 'drat', 'wt', 'qsec')]))$values`);
    const t = table(res, 'initEigen');
    for (let i = 0; i < 6; i++) expect(num(t, i, 'eigen')).toBeCloseTo(ev[i], TOL);
    expect(allTables(res).some((x) => x.name === 'kmo')).toBe(true);
    expect(allTables(res).some((x) => x.name === 'bartlett')).toBe(true);
  });
});

describe('重複量數變異數分析', () => {
  it('F 值與 aov(Error) 一致', async () => {
    const data = classData();
    await engine.sync(payload(data));
    const res = await run('anovaRM', { rmVars: ['前測', '後測', '追蹤'], bs: [] });
    const t = table(res, 'rmTable');
    const pick = (n: string) => JSON.stringify(data.find((v) => v.name === n)!.values);
    const [f] = await R(`local({ w <- data.frame(a = ${pick('前測').replace('[', 'c(').replace(']', ')')}, b = ${pick('後測').replace('[', 'c(').replace(']', ')')}, c = ${pick('追蹤').replace('[', 'c(').replace(']', ')')}); l <- data.frame(y = unlist(w), t = factor(rep(1:3, each = nrow(w))), s = factor(rep(seq_len(nrow(w)), 3))); summary(aov(y ~ t + Error(s / t), l))[[2]][[1]][['F value']][1] })`);
    expect(num(t, 0, 'F[none]')).toBeCloseTo(f, 4);
    expect(num(t, 0, 'df[none]')).toBe(2);
    expect(table(res, 'spherTable').rows.length).toBe(1);
  });
});

describe('遺漏值、篩選與邊界情況', () => {
  const data = classData();
  beforeAll(() => engine.sync(payload(data)));

  it('使用者定義遺漏值（999）自動排除', async () => {
    const t = table(await run('descriptives', { vars: ['期末考'], splitBy: [] }), 'descriptives');
    const fin = data.find((v) => v.name === '期末考')!.values as number[];
    const valid = fin.filter((x) => x !== 999);
    expect(num(t, 0, '期末考[n]')).toBe(valid.length);
    expect(num(t, 0, '期末考[missing]')).toBe(fin.length - valid.length);
    expect(num(t, 0, '期末考[mean]')).toBeCloseTo(valid.reduce((s, x) => s + x, 0) / valid.length, 8);
    expect(num(t, 0, '期末考[max]')).toBeLessThan(999);
  });

  it('空白儲存格視為遺漏值', async () => {
    const t = table(await run('descriptives', { vars: ['期中考'], splitBy: [] }), 'descriptives');
    const mid = data.find((v) => v.name === '期中考')!.values;
    expect(num(t, 0, '期中考[n]')).toBe(mid.filter((x) => x !== null).length);
  });

  it('次數分配：值標籤顯示在表格，百分比加總為 1', async () => {
    const res = await run('frequencies', { vars: ['性別'] });
    const t = tables(res.ok ? res.items : []).find((x) => x.columns.some((c) => c.name === 'counts'))!;
    expect(t.rows.map((r) => r[0].v)).toEqual(['男', '女']);
    expect(num(t, 0, 'counts') + num(t, 1, 'counts')).toBe(120);
    expect(num(t, 1, 'cumpc')).toBeCloseTo(1, 10);
  });

  it('篩選條件套用到分析：結果等於只分析被選取的觀察值', async () => {
    const region = data.find((v) => v.name === '地區')!.values;
    const mask = region.map((x) => x !== '南部');
    await engine.sync({ ...payload(data), changed: [], filter: mask });
    const res = await run('ttestIS', { vars: ['讀書時數'], group: ['地區'] }); // 篩選後剩兩組，可以做 t 檢定
    expect(res.ok && res.n).toBe(mask.filter(Boolean).length);
    const t = table(res, 'ttest');
    const hours = data.find((v) => v.name === '讀書時數')!.values as number[];
    const a = hours.filter((_, i) => region[i] === '中部'), b = hours.filter((_, i) => region[i] === '北部');
    const [stat] = await R(`t.test(c(${a.join(',')}), c(${b.join(',')}), var.equal = TRUE)$statistic`);
    expect(Math.abs(num(t, 0, 'stat[stud]'))).toBeCloseTo(Math.abs(stat), TOL);
    await engine.sync({ ...payload(data), changed: [], filter: null });
    const all = await run('descriptives', { vars: ['讀書時數'], splitBy: [] });
    expect(all.ok && all.n).toBe(120);
  });

  it('分組變數不是兩組時顯示中文錯誤訊息', async () => {
    const res = await run('ttestIS', { vars: ['期中考'], group: ['地區'] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(friendlyError(res.error).message).toBe('分組變數「地區」必須恰好有兩個組別');
  });

  it('邊界情況不會讓引擎當掉：變異數為零、樣本數極小、組別人數不等', async () => {
    const tiny: TestVar[] = [
      { name: 'y', values: [5, 5, 5, 5, 5, 5] },
      { name: 'z', values: [1, 2, 3, 4, 5, 9] },
      { name: 'g', values: [1, 1, 1, 1, 2, 2], measure: 'nominal' },
      { name: 'h', values: [1, 2, 2, 2, 2, 2], measure: 'nominal' },
    ];
    await engine.sync(payload(tiny));
    for (const [id, slots] of [
      ['ttestIS', { vars: ['y'], group: ['g'] }],
      ['ttestIS', { vars: ['z'], group: ['h'] }],
      ['anovaOneW', { deps: ['y'], group: ['g'] }],
      ['corrMatrix', { vars: ['y', 'z'] }],
      ['descriptives', { vars: ['y'], splitBy: [] }],
    ] as const) {
      const res = await run(id, slots as never);
      // 可以成功（統計量為 NaN）或回報錯誤，但一定要有回應，且錯誤能轉成中文
      if (!res.ok) expect(friendlyError(res.error).message.length).toBeGreaterThan(0);
    }
    // 引擎仍可繼續使用
    const ok = await run('ttestIS', { vars: ['z'], group: ['g'] });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(num(table(ok, 'desc'), 0, 'num[1]')).toBe(4);
  });
});

describe('中文資料：表格與圖表', () => {
  const data = classData();
  beforeAll(() => engine.sync(payload(data)));

  it('結果表格保留中文變數名稱與值標籤', async () => {
    const res = await run('ttestIS', { vars: ['期中考'], group: ['性別'] });
    expect(cell(table(res, 'ttest'), 0, 'var[stud]')).toBe('期中考');
    const desc = table(res, 'desc');
    expect([cell(desc, 0, 'group[1]'), cell(desc, 0, 'group[2]')]).toEqual(['男', '女']);
  });

  it('圖表為 SVG，中文以文字節點輸出（由瀏覽器以內建中文字型排字）', async () => {
    for (const [id, slots, expectText] of [
      ['chartBar', { x: ['地區'] }, '北部'],
      ['chartHist', { x: ['期中考'] }, '期中考成績'],
      ['chartBox', { y: ['期中考'], group: ['性別'] }, '女'],
      ['chartScatter', { x: ['期中考'], y: ['期末考'] }, '期末考成績'],
      ['chartMeans', { y: ['期中考'], group: ['地區'] }, '南部'],
    ] as const) {
      const res = await run(id, slots as never, { title: '測試標題' });
      expect(res.ok, id).toBe(true);
      const svg = images(res.ok ? res.items : [])[0];
      expect(svg, id).toContain('<svg');
      expect(svg, id).toMatch(new RegExp(`<text[^>]*>${expectText}</text>`));
      expect(svg, id).toContain('測試標題');
      // 單一配色：只用灰階
      const colours = [...svg.matchAll(/(?:fill|stroke): (#[0-9A-Fa-f]{6})/g)].map((m) => m[1].toUpperCase());
      for (const c of colours) expect(c.slice(1, 3) === c.slice(3, 5) && c.slice(3, 5) === c.slice(5, 7), `${id} 顏色 ${c}`).toBe(true);
    }
  });

  it('分析附屬的圖表（平均數圖、Q-Q 圖、殘差圖、陡坡圖）可產生', async () => {
    const cases: [string, AnalysisOptions['slots'], AnalysisOptions['opts']][] = [
      ['ttestIS', { vars: ['期中考'], group: ['性別'] }, { plots: true, qq: true }],
      ['descriptives', { vars: ['期中考', '地區'], splitBy: [] }, { hist: true, dens: true, box: true, bar: true }],
      ['anovaOneW', { deps: ['期中考'], group: ['地區'] }, { descPlot: true }],
      ['linReg', { dep: ['期末考'], covs: ['期中考'], factors: [], covs2: [], factors2: [] }, { qqPlot: true, resPlots: true }],
      ['efa', { vars: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'] }, { screePlot: true }],
    ];
    for (const [id, slots, opts] of cases) {
      const res = await run(id, slots, opts);
      expect(res.ok, id).toBe(true);
      const svgs = images(res.ok ? res.items : []);
      expect(svgs.length, id).toBeGreaterThan(0);
      // jmv 繪製的圖也採灰階
      for (const svg of svgs) {
        const colours = [...svg.matchAll(/(?:fill|stroke): (#[0-9A-Fa-f]{6})/g)].map((m) => m[1].toUpperCase());
        for (const c of colours) expect(c.slice(1, 3) === c.slice(3, 5) && c.slice(3, 5) === c.slice(5, 7), `${id} 顏色 ${c}`).toBe(true);
      }
    }
  });

  it('探索性因素分析能還原模擬資料的兩因素結構', async () => {
    const res = await run('efa', { vars: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'] }, { hideLoadings: 0 });
    const t = table(res, 'loadings');
    expect(t.columns.filter((c) => /^pc\d/.test(c.name)).length).toBe(2);
    const load = (r: number, c: string) => Math.abs(num(t, r, c));
    const f = (r: number) => (load(r, 'pc1') > load(r, 'pc2') ? 1 : 2);
    const row = (name: string) => t.rows.findIndex((x) => x[0].v === name);
    expect(new Set([f(row('q1')), f(row('q2')), f(row('q3'))]).size).toBe(1);
    expect(new Set([f(row('q4')), f(row('q5')), f(row('q6'))]).size).toBe(1);
    expect(f(row('q1'))).not.toBe(f(row('q4')));
  });

  it('反向題指定後 α 提高', async () => {
    const items = ['q1', 'q2', 'q3'];
    const a0 = num(table(await run('reliability', { vars: items, revItems: [] }), 'scale'), 0, 'alpha');
    const a1 = num(table(await run('reliability', { vars: items, revItems: ['q3'] }), 'scale'), 0, 'alpha');
    expect(a1).toBeGreaterThan(0.6);
    expect(a1).toBeGreaterThan(a0);
  });
});

describe('SPSS .sav', () => {
  it('匯出後再匯入，變數標籤、值標籤、測量尺度與遺漏值定義不變', async () => {
    const data = classData();
    const p = payload(data);
    await engine.sync(p);
    const bytes = await engine.writeSav(p.vars);
    expect(bytes.length).toBeGreaterThan(1000);
    expect(writeSavMeasures(bytes, p.vars.map((v) => v.measure))).toBe(true);
    const { ds } = datasetFromSav(await engine.readSav(bytes), bytes);
    expect(ds.nrow).toBe(120);
    expect(ds.vars.map((v) => v.name)).toEqual(p.vars.map((v) => v.name));
    for (const [i, v] of ds.vars.entries()) {
      const src = p.vars[i];
      expect(v.label, v.name).toBe(src.label);
      expect(v.measure, v.name).toBe(src.measure);
      expect(v.type, v.name).toBe(src.type);
      expect(v.valueLabels, v.name).toEqual(src.valueLabels);
      expect(v.missing, v.name).toEqual(src.missing);
      expect(ds.cols[v.id], v.name).toEqual(data[i].values);
    }
  });
});

describe('翻譯對照', () => {
  it('階段 1 分析的表格標題都有中文譯名', async () => {
    await engine.sync(payload(classData()));
    const cases: [string, AnalysisOptions['slots']][] = [
      ['descriptives', { vars: ['期中考'], splitBy: [] }],
      ['ttestOneS', { vars: ['期中考'] }],
      ['ttestIS', { vars: ['期中考'], group: ['性別'] }],
      ['ttestPS', { pairs: [{ i1: '前測', i2: '後測' }] }],
      ['anovaOneW', { deps: ['期中考'], group: ['地區'] }],
      ['corrMatrix', { vars: ['期中考', '期末考'] }],
      ['propTestN', { var: ['地區'] }],
      ['contTables', { rows: ['性別'], cols: ['及格'], layers: [] }],
    ];
    for (const [id, slots] of cases) {
      const res = await run(id, slots);
      for (const t of tables(res.ok ? res.items : [])) expect(hasTranslation(t.title), `${id}: ${t.title}`).toBe(true);
    }
  });
});
