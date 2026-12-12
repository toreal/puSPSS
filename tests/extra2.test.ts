// 第二批補齊功能的驗證測試：S-N-K／Duncan／Dunnett、逐步法（迴歸的強迫區塊、區別分析、Cox）、
// Box's M、Fisher 分類函數、交叉驗證、混合模型（交互作用、第二個隨機因子、重複量數的共變數結構）、
// KM 成對比較與分層、階層集群的相似性量數與組內連結、聚合加權、重新架構（多組、轉置）、McNemar 精確檢定。
// 基準：同一個 R 工作階段直接呼叫 R 的函數，或手算可得的小例子，或文獻上的 SPSS 輸出（iris 的 Box's M）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSIS_BY_ID, build, defaultOptions } from '../src/analyses/defs';
import type { AnalysisOptions } from '../src/analyses/types';
import type { RItem, RunResult } from '../src/engine/types';
import { hasTranslation } from '../src/results/i18n';
import { INTERPRETED, interpret } from '../src/help/interpret';
import { termId } from '../src/help/glossary';
import { setLang } from '../src/i18n';
import { NodeWebREngine } from './node-engine';
import { cell, classData, images, num, payload, plots3d, table, tables, type TestVar } from './helpers';

const engine = new NodeWebREngine();
const TOL = 5;
const R = (code: string) => engine.evalNumbers(code);
const bt = (n: string) => '`' + n + '`';

async function run(id: string, slots: AnalysisOptions['slots'], opts: AnalysisOptions['opts'] = {}): Promise<RunResult> {
  const def = ANALYSIS_BY_ID[id];
  const o = defaultOptions(def);
  Object.assign(o.slots, slots);
  Object.assign(o.opts, opts);
  const b = build(def, o);
  if (b.kind === 'incomplete') throw new Error(b.message);
  return b.kind === 'jmv' ? engine.run(b.req) : engine.chart(b.spec);
}
function ok(res: RunResult) {
  if (!res.ok) throw new Error('analysis failed: ' + res.error);
  return res;
}
const frame = (nums: string[], facs: string[] = []) =>
  '(function() { d <- pu_frame(list(' +
  [...nums.map((n) => bt(n) + ' = "numeric"'), ...facs.map((n) => bt(n) + ' = "factor"')].join(', ') +
  ')); names(d) <- paste0("v", seq_along(d)); d[stats::complete.cases(d), , drop = FALSE] })()';

const data = classData();
const names = new Set<string>();
const untranslated: string[] = [];
function checkStrings(items: RItem[], extraNames: string[] = []) {
  const known = [...data.map((v) => v.name), ...extraNames];
  for (const it of items) {
    if (it.type === 'group') checkStrings(it.items, extraNames);
    else if (it.type === 'table') {
      names.add(it.name);
      for (const s of [it.title, ...it.columns.flatMap((c) => [c.title, c.superTitle ?? '']), ...it.notes]) {
        if (s && /[A-Za-z]{3}/.test(s) && !hasTranslation(s) && !known.some((v) => s.includes(v)) && !/^ICC /.test(s)) untranslated.push(s);
      }
    } else if (it.type === 'image' && it.title && !hasTranslation(it.title)) untranslated.push(it.title);
  }
}

/** 把範例資料的前測、後測、追蹤疊成長格式（每人 3 列） */
function longData(): TestVar[] {
  const col = (n: string) => data.find((v) => v.name === n)!.values;
  const id: number[] = [], time: number[] = [], score: (number | null)[] = [], sex: number[] = [], region: string[] = [];
  const n = col('前測').length;
  for (let i = 0; i < n; i++)
    ['前測', '後測', '追蹤'].forEach((t, j) => {
      id.push(i + 1);
      time.push(j + 1);
      score.push(col(t)[i] as number);
      sex.push(col('性別')[i] as number);
      region.push(col('地區')[i] as string);
    });
  return [
    { name: 'id', values: id, measure: 'nominal' },
    { name: '時間', values: time, measure: 'ordinal' },
    { name: '分數', values: score },
    { name: '性別', values: sex, measure: 'nominal' },
    { name: '地區', values: region },
  ];
}

beforeAll(async () => {
  await engine.init();
  await engine.sync(payload(data));
});
afterAll(() => engine.close());

describe('事後比較 S-N-K、Duncan、Dunnett', () => {
  it('同質子集：手算例子', async () => {
    // A = 1,2,3；B = 2,3,4；C = 10,11,12。MSE = 1、每組 3 人、誤差自由度 6。
    // A 與 B 的全距統計量 q = 1 / sqrt(1/3)，兩組時等同 t 檢定：p = 2·P(t6 < −1.2247) → 不顯著，同一子集；C 自成一個子集。
    const small: TestVar[] = [
      { name: 'y', values: [1, 2, 3, 2, 3, 4, 10, 11, 12] },
      { name: 'g', values: ['A', 'A', 'A', 'B', 'B', 'B', 'C', 'C', 'C'] },
    ];
    await engine.sync(payload(small));
    const res = ok(await run('anovaOneW', { deps: ['y'], group: ['g'] }, { phExtra: ['snk', 'duncan'] }));
    checkStrings(res.items, ['y']);
    const [p2] = await R('2 * pt(-sqrt(1.5), 6)');
    for (const m of ['snk', 'duncan']) {
      const t = table(res, `ph_${m}_y`);
      expect(t.columns.map((c) => c.name)).toEqual(['g', 'n', 's1', 's2']);
      expect([cell(t, 0, 'g'), cell(t, 1, 'g'), cell(t, 2, 'g')]).toEqual(['A', 'B', 'C']);
      expect([num(t, 0, 's1'), num(t, 1, 's1'), cell(t, 2, 's1')]).toEqual([2, 3, null]);
      expect([cell(t, 0, 's2'), cell(t, 1, 's2'), num(t, 2, 's2')]).toEqual([null, null, 11]);
      expect(num(t, 3, 's1')).toBeCloseTo(p2, 6);
      expect(num(t, 3, 's2')).toBe(1);
    }
    await engine.sync(payload(data));
  });
  it('S-N-K 的顯著性等於 Studentized range 分配的機率；Duncan 較寬鬆', async () => {
    const res = ok(await run('anovaOneW', { deps: ['期末考'], group: ['年級'] }, { phExtra: ['snk', 'duncan'] }));
    checkStrings(res.items);
    const d = frame(['期末考'], ['年級']);
    const snk = table(res, 'ph_snk_期末考'), dun = table(res, 'ph_duncan_期末考');
    const k = snk.rows.length - 1;
    // 只有一個子集時，Sig. = 1 − ptukey(最大平均數 − 最小平均數的全距, k, 誤差自由度)
    if (snk.columns.length === 3) {
      const [p, pd] = await R(`local({ d <- ${d}; m <- tapply(d$v1, d$v2, mean); n <- table(d$v2); k <- length(m); a <- aov(v1 ~ v2, d); mse <- deviance(a) / a$df.residual
        q <- (max(m) - min(m)) / sqrt(mse / (k / sum(1 / n))); pr <- ptukey(q, k, a$df.residual); c(1 - pr, 1 - pr^(1 / (k - 1))) })`);
      expect(num(snk, k, 's1')).toBeCloseTo(p, TOL);
      if (dun.columns.length === 3) expect(num(dun, k, 's1')).toBeCloseTo(pd, TOL);
    }
    expect(dun.columns.length).toBeGreaterThanOrEqual(snk.columns.length);
  });
  it('Dunnett：與 multcomp::glht 的結果一致', async () => {
    const res = ok(await run('anovaOneW', { deps: ['期末考'], group: ['年級'] }, { phExtra: ['dunnett'], dunnettRef: 'first' }));
    checkStrings(res.items);
    const d = frame(['期末考'], ['年級']);
    const exp = await R(`local({ set.seed(1); d <- ${d}; s <- summary(multcomp::glht(aov(v1 ~ v2, d), linfct = multcomp::mcp(v2 = "Dunnett"))); c(s$test$coefficients, s$test$sigma, s$test$pvalues) })`);
    const t = table(res, 'ph_dunnett_期末考');
    expect(t.rows.length).toBe(3);
    for (let i = 0; i < 3; i++) {
      expect(num(t, i, 'md')).toBeCloseTo(exp[i], TOL);
      expect(num(t, i, 'se')).toBeCloseTo(exp[3 + i], TOL);
      expect(Math.abs(num(t, i, 'p') - exp[6 + i])).toBeLessThan(2e-3);
      expect(num(t, i, 'lower')).toBeLessThan(num(t, i, 'md'));
    }
    // 預設以最後一組為控制組（與 SPSS 相同）
    const last = ok(await run('anovaOneW', { deps: ['期末考'], group: ['年級'] }, { phExtra: ['dunnett'] }));
    expect(cell(table(last, 'ph_dunnett_期末考'), 0, 'g2')).toBe('4');
  });
});

describe('逐步迴歸：強迫進入的區塊與類別候選變數', () => {
  it('區塊 1 的變數留在每個模型裡，最後的係數與 lm 一致', async () => {
    const res = ok(await run('stepReg', { dep: ['期末考'], forced: ['q1'], covs: ['期中考', '讀書時數', '前測', '後測'], factors: [] }));
    checkStrings(res.items);
    const en = table(res, 'entered');
    expect(cell(en, 0, 'entered')).toBe('q1');
    const co = table(res, 'coef');
    const lastModel = cell(co, co.rows.length - 1, 'model');
    const rows = co.rows.map((_, i) => i).filter((i) => cell(co, i, 'model') === lastModel);
    const terms = rows.map((i) => String(cell(co, i, 'term')));
    expect(terms[1]).toBe('q1');
    const all = ['期末考', 'q1', '期中考', '讀書時數', '前測', '後測'];
    const d = frame(all);
    const sel = terms.slice(1).map((t) => 'v' + (all.indexOf(t) + 1));
    const exp = await R(`local({ d <- ${d}; coef(lm(v1 ~ ${sel.join(' + ')}, d)) })`);
    rows.forEach((r, j) => expect(num(co, r, 'b')).toBeCloseTo(exp[j], TOL));
  });
  it('類別變數編成虛擬變數後參與選取', async () => {
    const res = ok(await run('stepReg', { dep: ['期末考'], forced: [], covs: ['期中考'], factors: ['地區', '性別'] }, { method: 'backward', pout: 0.99 }));
    checkStrings(res.items);
    const co = table(res, 'coef');
    const first = co.rows.map((_, i) => i).filter((i) => cell(co, i, 'model') === '1').map((i) => String(cell(co, i, 'term')));
    expect(first.length).toBe(5);
    expect(first.filter((t) => t.startsWith('地區: ')).length).toBe(2);
    const d = frame(['期末考', '期中考'], ['地區', '性別']);
    const [r2] = await R(`local({ d <- ${d}; summary(lm(v1 ~ v2 + v3 + v4, d))$r.squared })`);
    expect(num(table(res, 'summary'), 0, 'r2')).toBeCloseTo(r2, TOL);
  });
});

describe('區別分析：iris（文獻上的 SPSS 輸出）', () => {
  it("Box's M、逐步法、Fisher 分類函數、交叉驗證", async () => {
    const cols = ['Sepal.Length', 'Sepal.Width', 'Petal.Length', 'Petal.Width'];
    const iris: TestVar[] = [];
    for (const c of cols) iris.push({ name: c, values: await R(`iris[["${c}"]]`) });
    iris.push({ name: 'Species', values: (await R('as.integer(iris$Species)')).map((i) => ['setosa', 'versicolor', 'virginica'][i - 1]) });
    await engine.sync(payload(iris));
    const res = ok(await run('discrim', { group: ['Species'], vars: cols }, { method: 'stepwise', boxM: true, fisher: true, loo: true }));
    checkStrings(res.items, [...cols, 'Species', 'setosa', 'versicolor', 'virginica']);
    // SPSS：Box's M = 146.663、F = 7.045、df1 = 20、df2 = 77566.751
    const bm = table(res, 'boxM');
    expect(num(bm, 0, 'm')).toBeCloseTo(146.663, 2);
    expect(num(bm, 0, 'F')).toBeCloseTo(7.045, 2);
    expect(num(bm, 0, 'df1')).toBe(20);
    expect(num(bm, 0, 'df2')).toBeCloseTo(77566.751, 0);
    // 逐步法：四個變數都進入，第一個是 Petal.Length；最後的 Wilks' Λ 等於 MANOVA 的結果
    const st = table(res, 'steps');
    expect(st.rows.length).toBe(4);
    expect(cell(st, 0, 'entered')).toBe('Petal.Length');
    const [wl, w1] = await R(`c(summary(manova(as.matrix(iris[, 1:4]) ~ Species, iris), test = "Wilks")$stats[1, 2], summary(manova(cbind(Petal.Length) ~ Species, iris), test = "Wilks")$stats[1, 2])`).catch(async () => [
      ...(await R('summary(manova(as.matrix(iris[, 1:4]) ~ Species, iris), test = "Wilks")$stats[1, 2]')),
      ...(await R('local({ a <- anova(lm(Petal.Length ~ Species, iris)); a[2, 2] / sum(a[, 2]) })')),
    ]);
    expect(num(st, 3, 'wilks')).toBeCloseTo(wl, TOL);
    expect(num(st, 0, 'wilks')).toBeCloseTo(w1, TOL);
    // Fisher 分類函數：係數 = 合併共變數矩陣的反矩陣 × 各組平均數
    const fi = table(res, 'fisher');
    const exp = await R(`local({ X <- as.matrix(iris[, 1:4]); g <- iris$Species; m <- rowsum(X, g) / 50; W <- crossprod(X - m[as.integer(g), ]); cf <- solve(W / 147) %*% t(m); c(cf[, 1], -0.5 * sum(m[1, ] * cf[, 1]) + log(1 / 3)) })`);
    for (let i = 0; i < 5; i++) expect(num(fi, i, 'g1')).toBeCloseTo(exp[i], 4);
    // 交叉驗證：與 MASS::lda(CV = TRUE) 的分類相同
    const cv = await R('local({ f <- MASS::lda(Species ~ ., iris, prior = rep(1 / 3, 3), CV = TRUE); as.vector(t(table(iris$Species, f$class))) })');
    const ct = table(res, 'classCv');
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(num(ct, i, `p${j + 1}`)).toBe(cv[i * 3 + j]);
    await engine.sync(payload(data));
  });
  it('逐步法沒有任何變數達到進入標準時回報看得懂的錯誤', async () => {
    const res = await run('discrim', { group: ['地區'], vars: ['q1', 'q2'] }, { method: 'stepwise', fin: 90, fout: 80 });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/PU_STEPNONE/);
  });
});

describe('線性混合模型：交互作用、第二個隨機因子、重複量數', () => {
  it('類別因子採指標對比（最後一組為參照），與 lmer 一致；交互作用的檢定為 Type III', async () => {
    const res = ok(await run('mixed', { dep: ['期末考'], cluster: ['地區'], covs: ['期中考'], factors: ['性別', '年級'], slopes: [] }, { inter: 'factors' }));
    checkStrings(res.items);
    const d = frame(['期末考', '期中考'], ['性別', '年級', '地區']);
    const exp = await R(`local({ d <- ${d}; contrasts(d$v3) <- contr.treatment(levels(d$v3), base = nlevels(d$v3)); contrasts(d$v4) <- contr.treatment(levels(d$v4), base = nlevels(d$v4))
      m <- lmerTest::lmer(v1 ~ v2 + v3 * v4 + (1 | v5), d); coef(summary(m))[, "Estimate"] })`);
    const fx = table(res, 'fixed');
    expect(fx.rows.length).toBe(exp.length);
    exp.forEach((e, i) => expect(num(fx, i, 'b')).toBeCloseTo(e, 4));
    expect(String(cell(fx, 2, 'term'))).toBe('性別: 男 – 女');
    const an = table(res, 'anova');
    expect(an.rows.map((r) => r[0].v)).toEqual(['期中考', '性別', '年級', '性別 ✻ 年級']);
    const f = await R(`local({ d <- ${d}; contrasts(d$v3) <- contr.sum(nlevels(d$v3)); contrasts(d$v4) <- contr.sum(nlevels(d$v4)); anova(lmerTest::lmer(v1 ~ v2 + v3 * v4 + (1 | v5), d), type = 3)[, "F value"] })`);
    f.forEach((e, i) => expect(num(an, i, 'F')).toBeCloseTo(e, 4));
  });
  it('兩個隨機因子', async () => {
    const res = ok(await run('mixed', { dep: ['期末考'], cluster: ['地區'], covs: ['期中考'], factors: [], slopes: [], cluster2: ['年級'] }));
    checkStrings(res.items);
    const d = frame(['期末考', '期中考'], ['地區', '年級']);
    const exp = await R(`local({ d <- ${d}; m <- lmerTest::lmer(v1 ~ v2 + (1 | v3) + (1 | v4), d); c(lme4::fixef(m), as.data.frame(lme4::VarCorr(m))$vcov) })`);
    expect(num(table(res, 'fixed'), 1, 'b')).toBeCloseTo(exp[1], 4);
    const rc = table(res, 'random');
    expect(rc.rows.length).toBe(3);
    expect(rc.rows.map((r) => r[0].v).sort()).toEqual(['Residual', '地區', '年級'].sort());
    expect(rc.rows.reduce((s, _, i) => s + num(rc, i, 'var'), 0)).toBeCloseTo(exp[2] + exp[3] + exp[4], 3);
  });
  it('重複量數的共變數結構（CS、AR1、UN）與 nlme::gls 一致', async () => {
    const long = longData();
    await engine.sync(payload(long));
    const d = '(function() { d <- pu_frame(list(`分數` = "numeric", `時間` = "factor", `性別` = "factor", id = "factor")); names(d) <- c("y", "t", "g", "id"); d$ti <- as.integer(d$t); d })()';
    const cors = { cs: 'nlme::corCompSymm(form = ~ 1 | id)', ar1: 'nlme::corAR1(form = ~ ti | id)', un: 'nlme::corSymm(form = ~ ti | id)' } as const;
    for (const ct of ['cs', 'ar1', 'un'] as const) {
      const res = ok(await run('mixed', { dep: ['分數'], cluster: ['id'], covs: [], factors: ['時間', '性別'], slopes: [], repeated: ['時間'] }, { covtype: ct, ci: true }));
      checkStrings(res.items, ['id', '時間', '分數']);
      const exp = await R(`local({ d <- ${d}; contrasts(d$t) <- contr.treatment(levels(d$t), base = 3); contrasts(d$g) <- contr.treatment(levels(d$g), base = 2)
        m <- nlme::gls(y ~ t + g, d, correlation = ${cors[ct]}${ct === 'un' ? ', weights = nlme::varIdent(form = ~ 1 | t)' : ''}, method = "REML"); c(coef(m), -2 * as.numeric(logLik(m)), m$sigma^2) })`);
      const fx = table(res, 'fixed');
      for (let i = 0; i < 4; i++) expect(num(fx, i, 'b')).toBeCloseTo(exp[i], 3);
      const info = table(res, 'info');
      const ll = info.rows.find((r) => r[0].v === '-2 Log Likelihood')!;
      expect(Number(ll[1].v)).toBeCloseTo(exp[4], 2);
      const cp = table(res, 'covpar');
      if (ct === 'cs') expect(num(cp, 0, 'est') + num(cp, 1, 'est')).toBeCloseTo(exp[5], 3);
      if (ct === 'ar1') expect(num(cp, 0, 'est')).toBeCloseTo(exp[5], 3);
      if (ct === 'un') expect(cp.rows.length).toBe(6);
      expect(table(res, 'anova').rows.length).toBe(2);
    }
    // 複合對稱等同隨機截距模型：固定效果相同
    const cs = ok(await run('mixed', { dep: ['分數'], cluster: ['id'], covs: [], factors: ['時間'], slopes: [], repeated: ['時間'] }, { covtype: 'cs' }));
    const ri = ok(await run('mixed', { dep: ['分數'], cluster: ['id'], covs: [], factors: ['時間'], slopes: [] }));
    for (let i = 0; i < 3; i++) expect(num(table(cs, 'fixed'), i, 'b')).toBeCloseTo(num(table(ri, 'fixed'), i, 'b'), 3);
    // 同一位受試者在同一時間點有兩筆資料時回報錯誤
    const dup = await run('mixed', { dep: ['分數'], cluster: ['性別'], covs: [], factors: [], slopes: [], repeated: ['時間'] }, { covtype: 'ar1' });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toMatch(/PU_REPDUP/);
    await engine.sync(payload(data));
  });
});

describe('存活分析：成對比較、分層、中位數的標準誤', () => {
  it('成對比較等於只取兩組做 Log Rank 檢定；分層檢定與 survdiff + strata 一致', async () => {
    const res = ok(await run('survKM', { time: ['讀書時數'], status: ['及格'], group: ['地區'], strata: ['性別'] }, { tests: ['logrank'], pairwise: true, plot: false }));
    checkStrings(res.items);
    const d = frame(['讀書時數', '及格'], ['地區', '性別']);
    const [chi] = await R(`local({ d <- ${d}; survival::survdiff(survival::Surv(v1, v2 == 1) ~ v3 + survival::strata(v4), d)$chisq })`);
    expect(num(table(res, 'tests'), 0, 'chi')).toBeCloseTo(chi, TOL);
    const pw = table(res, 'pairwise');
    expect(pw.rows.length).toBe(3);
    const g1 = String(cell(pw, 0, 'g1')), g2 = String(cell(pw, 0, 'g2'));
    const [c12] = await R(`local({ d <- ${d}; d <- d[d$v3 %in% c("${g1}", "${g2}"), ]; survival::survdiff(survival::Surv(v1, v2 == 1) ~ v3 + survival::strata(v4), d)$chisq })`);
    expect(num(pw, 0, 'chi')).toBeCloseTo(c12, TOL);
  });
  it('中位數與標準誤：手算例子', async () => {
    // 10 人、時間 1–10、全部發生事件：S(5) = 0.5 → 中位數 5；
    // se(S(5)) = sqrt(0.5·0.5/10)；f = (S(4) − S(6)) / (6 − 4) = 0.1 → se = 1.5811
    await engine.sync(payload([{ name: 't', values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, { name: 's', values: Array(10).fill(1), measure: 'nominal' }]));
    const res = ok(await run('survKM', { time: ['t'], status: ['s'], group: [] }, { plot: false }));
    const m = table(res, 'means');
    expect(num(m, 0, 'med')).toBe(5);
    expect(num(m, 0, 'medse')).toBeCloseTo(Math.sqrt(0.025) / 0.1, 6);
    expect(num(m, 0, 'medlo')).toBeCloseTo(5 - 1.959964 * Math.sqrt(0.025) / 0.1, 4);
    await engine.sync(payload(data));
  });
});

describe('Cox 迴歸：參照組、逐步法、分層、時間相依共變數', () => {
  it('預設以最後一個類別為參照組（係數與第一組為參照時正負相反）', async () => {
    const last = ok(await run('survCox', { time: ['讀書時數'], status: ['及格'], covs: ['期中考'], factors: ['性別'] }, { plot: true }));
    checkStrings(last.items);
    const first = ok(await run('survCox', { time: ['讀書時數'], status: ['及格'], covs: ['期中考'], factors: ['性別'] }, { ref: 'first' }));
    expect(num(table(last, 'coef'), 1, 'b')).toBeCloseTo(-num(table(first, 'coef'), 1, 'b'), TOL);
    expect(String(cell(table(last, 'coef'), 1, 'term'))).toBe('性別: 男 – 女');
    expect(String(cell(table(first, 'coef'), 1, 'term'))).toBe('性別: 女 – 男');
    expect(images(last.items).length).toBe(1);
  });
  it('向前與向後逐步：最後的模型與直接以選出的變數配適 coxph 相同', async () => {
    const all = ['期中考', '前測', '後測', 'q1', 'q2'];
    for (const method of ['forward', 'backward']) {
      const res = ok(await run('survCox', { time: ['讀書時數'], status: ['及格'], covs: all, factors: [] }, { method, pin: 0.2, pout: 0.25 }));
      checkStrings(res.items);
      const co = table(res, 'coef');
      const sel = co.rows.map((r) => String(r[0].v));
      expect(sel.length).toBeGreaterThan(0);
      expect(sel.length).toBeLessThan(all.length);
      const d = frame(['讀書時數', '及格', ...all]);
      const exp = await R(`local({ d <- ${d}; coef(survival::coxph(survival::Surv(v1, v2 == 1) ~ ${sel.map((s) => 'v' + (all.indexOf(s) + 3)).join(' + ')}, d, ties = "breslow")) })`);
      exp.forEach((e, i) => expect(num(co, i, 'b')).toBeCloseTo(e, 4));
      // 留在模型裡的變數都達到移除標準以下；第一步進入的分數檢定等於單變數模型的分數檢定
      for (let i = 0; i < sel.length; i++) expect(num(co, i, 'p')).toBeLessThan(0.25);
      if (method === 'forward') {
        const st = table(res, 'steps');
        const v = 'v' + (all.indexOf(String(cell(st, 0, 'entered'))) + 3);
        const [sc] = await R(`local({ d <- ${d}; summary(survival::coxph(survival::Surv(v1, v2 == 1) ~ ${v}, d, ties = "breslow"))$sctest[["test"]] })`);
        expect(num(st, 0, 'chi')).toBeCloseTo(sc, 4);
      }
    }
  });
  it('分層與時間相依共變數：與 coxph 的 strata()、tt() 一致', async () => {
    const res = ok(await run('survCox', { time: ['讀書時數'], status: ['及格'], covs: ['期中考'], factors: [], strata: ['性別'], tvars: ['期中考'] }));
    checkStrings(res.items);
    const d = frame(['讀書時數', '及格', '期中考'], ['性別']);
    const exp = await R(`local({ d <- ${d}; coef(survival::coxph(survival::Surv(v1, v2 == 1) ~ v3 + tt(v3) + survival::strata(v4), d, ties = "breslow", tt = function(x, t, ...) x * t)) })`);
    const co = table(res, 'coef');
    expect(num(co, 0, 'b')).toBeCloseTo(exp[0], 4);
    expect(num(co, 1, 'b')).toBeCloseTo(exp[1], 4);
    expect(String(cell(co, 1, 'term'))).toBe('T_ ✻ 期中考');
  });
});

describe('階層集群：相似性量數、組內連結、集群成員表', () => {
  it('Pearson 相關與餘弦：與 hclust(1 − 相似性) 一致，係數為相似性', async () => {
    const vs = ['前測', '後測', '追蹤', '期中考'];
    const d = frame(vs);
    for (const [measure, expr] of [['pearson', '1 - cor(t(x))'], ['cosine', '1 - tcrossprod(x) / outer(sqrt(rowSums(x^2)), sqrt(rowSums(x^2)))']] as const) {
      const res = ok(await run('clusterH', { vars: vs }, { measure, method: 'average', scheduleAll: true, membership: true }));
      checkStrings(res.items);
      const exp = await R(`local({ x <- as.matrix(${d}); hc <- hclust(as.dist(${expr}), "average"); c(1 - hc$height[1:3], table(cutree(hc, 3))) })`);
      const sc = table(res, 'schedule');
      for (let i = 0; i < 3; i++) expect(num(sc, i, 'coef')).toBeCloseTo(exp[i], TOL);
      const sizes = [0, 1, 2].map((i) => num(table(res, 'sizes'), i, 'n')).sort();
      expect(sizes).toEqual(exp.slice(3).sort());
      expect(table(res, 'membership').rows.length).toBe(sizes.reduce((a, b) => a + b, 0));
    }
    const bad = await run('clusterH', { vars: vs }, { measure: 'pearson', method: 'ward' });
    expect(bad.ok).toBe(false);
  });
  it('Minkowski 距離與 dist(method = "minkowski") 一致', async () => {
    const vs = ['前測', '後測'];
    const res = ok(await run('clusterH', { vars: vs }, { measure: 'minkowski', power: 3, method: 'complete', scheduleAll: true }));
    const [h] = await R(`local({ x <- as.matrix(${frame(vs)}); h <- hclust(dist(x, method = "minkowski", p = 3), "complete")$height; h[length(h)] })`);
    const sc = table(res, 'schedule');
    expect(num(sc, sc.rows.length - 1, 'coef')).toBeCloseTo(h, TOL);
  });
  it('組內連結：手算例子', async () => {
    // 一維資料 0, 1, 3, 7（歐氏距離）。
    // 第 1 步：{0,1} 距離 1 最小。第 2 步：{0,1,3} 群內平均 (1+3+2)/3 = 2；{3,7} = 4 → 併 {0,1,3}。
    // 第 3 步：全部併成一群，六個成對距離 1,3,7,2,6,4 的平均 = 23/6。
    await engine.sync(payload([{ name: 'x', values: [0, 1, 3, 7] }]));
    const res = ok(await run('clusterH', { vars: ['x'] }, { measure: 'euclid', method: 'within', k: 2 }));
    checkStrings(res.items, ['x']);
    const sc = table(res, 'schedule');
    expect([num(sc, 0, 'coef'), num(sc, 1, 'coef')]).toEqual([1, 2]);
    expect(num(sc, 2, 'coef')).toBeCloseTo(23 / 6, 10);
    expect(ok(res).saved?.[0].values).toEqual([1, 1, 1, 2]);
    expect(images(res.items).length).toBe(1);
    await engine.sync(payload(data));
  });
});

describe('聚合套用加權；重新架構的多組變數與轉置', () => {
  it('加權後的平均數、總和、標準差、個數', async () => {
    const small: TestVar[] = [
      { name: 'g', values: ['a', 'a', 'a', 'b', 'b'] },
      { name: 'x', values: [1, 2, 4, 10, 20] },
      { name: 'w', values: [1, 2, 1, 3, 0] },
    ];
    await engine.sync({ ...payload(small), weight: 'w' });
    const r = await engine.dataOp({ op: 'aggregate', by: ['g'], aggs: ['mean', 'sum', 'sd', 'n', 'median'].map((fn) => ({ src: 'x', fn, name: fn })), count: 'N', mode: 'replace' });
    if (!r.ok) throw new Error(r.error);
    expect(r.weighted).toBe(true);
    const v = (n: string) => r.vars.find((x) => x.name === n)!.values;
    // a 組展開後是 1, 2, 2, 4：平均 2.25、總和 9、個數 4、中位數 2
    expect(v('mean')).toEqual([2.25, 10]);
    expect(v('sum')).toEqual([9, 30]);
    expect(v('n')).toEqual([4, 3]);
    expect(v('N')).toEqual([4, 3]);
    expect(v('median')).toEqual([2, 10]);
    const [sd] = await R('sd(c(1, 2, 2, 4))');
    expect(v('sd')[0] as number).toBeCloseTo(sd, 10);
    expect(v('sd')[1]).toBe(0);
    await engine.sync({ ...payload(small), weight: null });
    const u = await engine.dataOp({ op: 'aggregate', by: ['g'], aggs: [{ src: 'x', fn: 'mean', name: 'm' }], count: null, mode: 'replace' });
    expect(u.ok && (u.vars[1].values[0] as number)).toBeCloseTo(7 / 3, 10);
  });
  it('寬轉長：同時建立兩個目標變數', async () => {
    const wide: TestVar[] = [
      { name: 'id', values: [1, 2] },
      { name: 'a1', values: [10, 20] },
      { name: 'a2', values: [11, null] },
      { name: 'b1', values: [5, 6] },
      { name: 'b2', values: [7, null] },
    ];
    await engine.sync(payload(wide));
    const r = await engine.dataOp({ op: 'tolong', keep: ['id'], stacks: [{ name: 'A', vars: ['a1', 'a2'] }, { name: 'B', vars: ['b1', 'b2'] }], indexName: 't', dropMissing: false });
    if (!r.ok) throw new Error(r.error);
    expect(r.vars.map((x) => x.name)).toEqual(['id', 't', 'A', 'B']);
    expect(r.vars[2].values).toEqual([10, 11, 20, null]);
    expect(r.vars[3].values).toEqual([5, 7, 6, null]);
    // 捨棄遺漏值：兩個目標變數都遺漏的列才捨棄
    const dr = await engine.dataOp({ op: 'tolong', keep: ['id'], stacks: [{ name: 'A', vars: ['a1', 'a2'] }, { name: 'B', vars: ['b1', 'b2'] }], indexName: 't', dropMissing: true });
    expect(dr.ok && dr.n).toBe(3);
    const bad = await engine.dataOp({ op: 'tolong', keep: [], stacks: [{ name: 'A', vars: ['a1', 'a2'] }, { name: 'B', vars: ['b1'] }], indexName: 't', dropMissing: false });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/PU_RESHAPEUNEQ/);
  });
  it('轉置：變數變成觀察值', async () => {
    const d: TestVar[] = [
      { name: '名稱', values: ['甲', '乙', '甲'] },
      { name: 'x', values: [1, 2, 3] },
      { name: 'y', values: [4, null, 6] },
    ];
    await engine.sync(payload(d));
    const r = await engine.dataOp({ op: 'transpose', vars: ['x', 'y'], names: '名稱' });
    if (!r.ok) throw new Error(r.error);
    expect(r.n).toBe(2);
    expect(r.vars.map((v) => v.name)).toEqual(['CASE_LBL', '甲', '乙', '甲_1']);
    expect(r.vars[0].values).toEqual(['x', 'y']);
    expect(r.vars[1].values).toEqual([1, 4]);
    expect(r.vars[2].values).toEqual([2, null]);
    const r2 = await engine.dataOp({ op: 'transpose', vars: ['x', 'y'], names: null });
    expect(r2.ok && r2.vars.map((v) => v.name)).toEqual(['CASE_LBL', 'var001', 'var002', 'var003']);
    await engine.sync(payload(data));
  });
});

describe('McNemar 精確檢定', () => {
  it('與 binom.test 一致', async () => {
    await engine.sync(payload([
      { name: 'a', values: [1, 1, 1, 1, 0, 0, 0, 0, 1, 0, 1, 1], measure: 'nominal' },
      { name: 'b', values: [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0], measure: 'nominal' },
    ]));
    const res = ok(await run('contTablesPaired', { rows: ['a'], cols: ['b'] }));
    checkStrings(res.items, ['a', 'b']);
    const t = table(res, 'mcnemarExact');
    // 不一致的配對：a=1,b=0 有 5 對；a=0,b=1 有 1 對
    expect([num(t, 0, 'b'), num(t, 0, 'c')].sort()).toEqual([1, 5]);
    const [p] = await R('binom.test(1, 6)$p.value');
    expect(num(t, 0, 'p')).toBeCloseTo(p, 10);
    await engine.sync(payload(data));
  });
});

describe('圖表編輯器的外觀設定', () => {
  it('彩色、數值標籤、橫向、座標軸範圍與刻度', async () => {
    const grey = ok(await run('chartBar', { x: ['地區'], group: ['性別'] }, {}));
    expect(images(grey.items)[0]).not.toMatch(/#4477AA/i);
    const res = ok(await run('chartBar', { x: ['地區'], group: ['性別'] }, { palette: 'color', labels: true, flip: true, grid: true, legend: 'right', fontSize: 16, font: 'serif', ymin: '0', ymax: '60', ystep: '20' }));
    const svg = images(res.items)[0];
    expect(svg).toMatch(/#4477AA/i);
    expect(svg).toMatch(/#EE6677/i);
    // 刻度 0、20、40、60 都在圖上，沒有 10 或 30
    for (const t of ['0', '20', '40', '60']) expect(svg).toMatch(new RegExp(`>${t}</text>`));
    expect(svg).not.toMatch(/>30<\/text>/);
    const one = ok(await run('chartBar', { x: ['地區'] }, { color: '#228833', labels: true }));
    expect(images(one.items)[0]).toMatch(/#228833/i);
    const sc = ok(await run('chartScatter', { x: ['期中考'], y: ['期末考'], group: ['性別'] }, { palette: 'color', regline: true, xmin: '40', xmax: '100', xstep: '20', width: 600, height: 400 }));
    expect(images(sc.items)[0]).toMatch(/#4477AA/i);
    expect(images(sc.items)[0]).toMatch(/width='600/);
    for (const id of ['chartLine', 'chartHist', 'chartBox', 'chartMeans', 'chartPie', 'chartQQ']) {
      const slots: AnalysisOptions['slots'] = id === 'chartLine' ? { x: ['年級'], y: ['期末考'], group: ['性別'] } : id === 'chartPie' ? { x: ['地區'] } : id === 'chartHist' || id === 'chartQQ' ? { x: ['期末考'] } : { y: ['期末考'], group: ['年級'] };
      const r = ok(await run(id, slots, { palette: 'color', grid: true, ymin: '0', flip: true, labels: true, legend: 'top' }));
      expect(images(r.items).length, id).toBe(1);
    }
  });
  it('最大值不大於最小值時回報看得懂的錯誤', async () => {
    const res = await run('chartHist', { x: ['期末考'] }, { ymin: '10', ymax: '5' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/PU_AXISRANGE/);
  });
});

describe('個別結果專用的分割、加權與篩選（語法逐段生效）', () => {
  it('scope 取代全域設定，執行後全域設定不變', async () => {
    const def = ANALYSIS_BY_ID.frequencies;
    const o = defaultOptions(def);
    o.slots.vars = ['年級'];
    const b = build(def, o);
    if (b.kind !== 'jmv') throw new Error('unexpected');
    const sex = data.find((v) => v.name === '性別')!.values;
    const mask = sex.map((x) => x === 1);
    const scoped = ok(await engine.run({ ...b.req, scope: { split: [], splitMode: 'separate', weight: null, filter: mask } }));
    expect(scoped.n).toBe(mask.filter(Boolean).length);
    const split = ok(await engine.run({ ...b.req, scope: { split: ['性別'], splitMode: 'separate', weight: null, filter: null } }));
    expect(split.items.filter((it) => it.type === 'group').length).toBe(2);
    const weighted = ok(await engine.run({ ...b.req, scope: { split: [], splitMode: 'separate', weight: '年級', filter: null } }));
    expect(weighted.n).toBe((data.find((v) => v.name === '年級')!.values as number[]).reduce((a, x) => a + x, 0));
    // 之後不帶 scope 的分析仍採用全域設定（未篩選、未分割、未加權）
    const plain = ok(await engine.run(b.req));
    expect(plain.n).toBe(sex.length);
    expect(plain.items.some((it) => it.type === 'group' && it.name.startsWith('split'))).toBe(false);
    // 圖表也適用
    const cdef = ANALYSIS_BY_ID.chartBar;
    const co = defaultOptions(cdef);
    co.slots.x = ['地區'];
    const cb = build(cdef, co);
    if (cb.kind !== 'chart') throw new Error('unexpected');
    const chart = ok(await engine.chart({ ...cb.spec, scope: { split: [], splitMode: 'separate', weight: null, filter: mask } }));
    expect(chart.n).toBe(mask.filter(Boolean).length);
  });
});

describe('翻譯', () => {
  it('新增的表格標題、欄位與註解都有中文對照', () => {
    expect([...new Set(untranslated)]).toEqual([]);
    expect(names.size).toBeGreaterThan(20);
    expect(tables([]).length).toBe(0);
  });
});

describe('小數加權：直接以加權值計算', () => {
  // 把加權值 3 的觀察值拆成兩列各 1.5：小數加權的結果必須等於整數加權（重複資料列，由 jmv 計算）的結果
  const base = classData(60, 11);
  const w = base[0].values.map((_, i) => 1 + (i % 3));
  const intData: TestVar[] = [...base, { name: 'w', values: w }];
  const fracData: TestVar[] = [...base.map((v) => ({ ...v, values: v.values.flatMap((x, i) => (w[i] === 3 ? [x, x] : [x])) })), { name: 'w', values: w.flatMap((x) => (x === 3 ? [1.5, 1.5] : [x])) }];
  const both = async (id: string, slots: AnalysisOptions['slots'], opts: AnalysisOptions['opts'] = {}) => {
    await engine.sync({ ...payload(intData), weight: 'w' });
    const a = ok(await run(id, slots, opts));
    await engine.sync({ ...payload(fracData), weight: 'w' });
    const b = ok(await run(id, slots, opts));
    expect(a.warnings).toEqual([]);
    expect(b.warnings).toEqual(['PU_WEIGHT_DIRECT']);
    expect(b.n).toBeCloseTo(a.n, 8);
    checkStrings(b.items, ['w']);
    return { jmv: a, direct: b };
  };
  it('獨立樣本 t 檢定（Student 與 Welch）', async () => {
    const r = await both('ttestIS', { vars: ['期末考'], group: ['性別'] }, { welchs: true });
    const j = table(r.jmv, 'ttest'), d = table(r.direct, 'ttest');
    for (const [jc, dc] of [['stat[stud]', 0], ['stat[welc]', 1]] as const) expect(num(d, dc, 't')).toBeCloseTo(num(j, 0, jc), TOL);
    expect(num(d, 0, 'p')).toBeCloseTo(num(j, 0, 'p[stud]'), TOL);
    expect(num(d, 1, 'df')).toBeCloseTo(num(j, 0, 'df[welc]'), TOL);
  });
  it('單一樣本與成對樣本 t 檢定', async () => {
    const one = await both('ttestOneS', { vars: ['期中考'] }, { testValue: 60 });
    expect(num(table(one.direct, 'ttest'), 0, 't')).toBeCloseTo(num(table(one.jmv, 'ttest'), 0, 'stat[stud]'), TOL);
    expect(num(table(one.direct, 'ttest'), 0, 'df')).toBeCloseTo(num(table(one.jmv, 'ttest'), 0, 'df[stud]'), TOL);
    const ps = await both('ttestPS', { pairs: [{ i1: '前測', i2: '後測' }] });
    expect(num(table(ps.direct, 'ttest'), 0, 't')).toBeCloseTo(num(table(ps.jmv, 'ttest'), 0, 'stat[stud]'), TOL);
  });
  it('單因子變異數分析（Fisher 與 Welch）', async () => {
    const r = await both('anovaOneW', { deps: ['期末考'], group: ['年級'] });
    const j = table(r.jmv, 'anova'), d = table(r.direct, 'anova');
    expect(num(d, 0, 'F')).toBeCloseTo(num(j, 0, 'F[welch]'), TOL);
    expect(num(d, 1, 'F')).toBeCloseTo(num(j, 0, 'F[fisher]'), TOL);
    expect(num(d, 0, 'df2')).toBeCloseTo(num(j, 0, 'df2[welch]'), TOL);
    expect(num(d, 1, 'p')).toBeCloseTo(num(j, 0, 'p[fisher]'), TOL);
  });
  it('相關與線性迴歸', async () => {
    const c = await both('corrMatrix', { vars: ['期中考', '期末考'] });
    const jm = table(c.jmv, 'matrix');
    const rj = jm.rows.flatMap((row) => row.map((x) => x.v)).filter((x): x is number => typeof x === 'number' && Math.abs(x) < 1 && Math.abs(x) > 0.05)[0];
    expect(num(table(c.direct, 'matrix'), 0, 'r')).toBeCloseTo(rj, TOL);
    const l = await both('linReg', { dep: ['期末考'], covs: ['期中考', '讀書時數'], factors: ['性別'], covs2: [], factors2: [] });
    const cj = tables(l.jmv.items).find((t) => t.name === 'coef')!, cd = table(l.direct, 'coef');
    // jmv 的係數表在類別變數前多一列標題（沒有數字）
    const jr = cj.rows.map((_, i) => i).filter((i) => typeof cell(cj, i, 'est') === 'number');
    expect(cd.rows.length).toBe(jr.length);
    jr.forEach((r, i) => {
      expect(num(cd, i, 'b')).toBeCloseTo(num(cj, r, 'est'), TOL);
      expect(num(cd, i, 'se')).toBeCloseTo(num(cj, r, 'se'), TOL);
    });
    expect(num(table(l.direct, 'modelFit'), 0, 'r2')).toBeCloseTo(num(tables(l.jmv.items).find((t) => t.name === 'modelFit')!, 0, 'r2'), TOL);
  });
  it('描述性統計：個數為加權值的總和；分割檔案時每一組各自計算', async () => {
    const r = await both('descriptives', { vars: ['期中考'], splitBy: [] });
    const d = table(r.direct, 'descriptives');
    const [m, sd, n] = await R('local({ x <- pu_column("期中考", "numeric"); w <- pu_column("w", "numeric"); ok <- !is.na(x); x <- rep(x[ok], times = round(w[ok] * 2)); c(mean(x), sqrt(sum((x - mean(x))^2) / 2 / (length(x) / 2 - 1)), length(x) / 2) })');
    expect(num(d, 0, 'mean')).toBeCloseTo(m, TOL);
    expect(num(d, 0, 'sd')).toBeCloseTo(sd, TOL);
    expect(num(d, 0, 'n')).toBeCloseTo(n, TOL);
    await engine.sync({ ...payload(fracData), weight: 'w', split: ['性別'] });
    const sp = ok(await run('descriptives', { vars: ['期中考'], splitBy: [] }));
    expect(sp.items.filter((it) => it.type === 'group').length).toBe(2);
    // 沒有直接加權版本的分析仍四捨五入
    await engine.sync({ ...payload(fracData), weight: 'w' });
    const other = ok(await run('reliability', { vars: ['q1', 'q2', 'q3'], revItems: [] }));
    expect(other.warnings).toContain('PU_WEIGHT_ROUNDED');
    await engine.sync(payload(data));
  });
});

describe('3D 散佈圖', () => {
  it('回傳有效觀察值的座標、分組與迴歸平面（與 lm 一致）', async () => {
    const res = ok(await run('chartScatter3D', { x: ['期中考'], y: ['讀書時數'], z: ['期末考'], group: ['性別'] }, { plane: true, drop: true, size: 150, zlab: '成績' }));
    const [p] = plots3d(res.items);
    expect(images(res.items).length).toBe(0);
    const d = frame(['期中考', '讀書時數', '期末考']);
    const [n] = await R(`nrow(${d})`);
    expect(res.n).toBe(n);
    expect(p.x.length).toBe(n);
    expect(p.y.length).toBe(n);
    expect(p.z.length).toBe(n);
    expect(p.rows.length).toBe(n);
    // 期中考有遺漏值、期末考有遺漏值代碼 999：這些列不在圖上
    expect(n).toBeLessThan(120);
    expect(Math.max(...p.z)).toBeLessThan(999);
    expect(new Set(p.rows).size).toBe(n);
    expect(p.levels).toEqual(['男', '女']);
    expect(p.g!.every((g) => g === 0 || g === 1)).toBe(true);
    expect(p.labels).toMatchObject({ z: '成績', group: '性別' });
    expect(p.drop).toBe(true);
    expect(p.size).toBeCloseTo(1.5, 10);
    const coef = await R(`local({ d <- ${d}; f <- lm(v3 ~ v1 + v2, d); c(coef(f), summary(f)$r.squared) })`);
    expect(p.plane!.b0).toBeCloseTo(coef[0], TOL);
    expect(p.plane!.b1).toBeCloseTo(coef[1], TOL);
    expect(p.plane!.b2).toBeCloseTo(coef[2], TOL);
    expect(p.plane!.r2).toBeCloseTo(coef[3], TOL);
  });

  it('沒有分組、不畫平面時不帶這些欄位；有效資料太少時回報錯誤', async () => {
    const res = ok(await run('chartScatter3D', { x: ['期中考'], y: ['讀書時數'], z: ['期末考'] }));
    const [p] = plots3d(res.items);
    expect(p.levels).toBeUndefined();
    expect(p.plane ?? null).toBeNull();
    expect(p.drop).toBe(false);
    expect(p.labels.x).toBe('期中考成績');
    await engine.sync({ ...payload(data), filter: Array.from({ length: 120 }, (_, i) => i < 2) });
    const few = await run('chartScatter3D', { x: ['期中考'], y: ['讀書時數'], z: ['期末考'] });
    expect(few.ok).toBe(false);
    if (!few.ok) expect(few.error).toMatch(/PU_FEWDATA/);
    await engine.sync(payload(data));
  });
});

describe('依結果產生的解讀（以 jmv 實際輸出的表格）', () => {
  const ctx = { label: (s: string) => s, term: (s: string) => s };
  async function reading(id: string, slots: AnalysisOptions['slots'], opts: AnalysisOptions['opts'] = {}) {
    const def = ANALYSIS_BY_ID[id];
    const o = defaultOptions(def);
    Object.assign(o.slots, slots);
    Object.assign(o.opts, opts);
    const res = ok(await run(id, slots, opts));
    setLang('en');
    try {
      return { res, lines: interpret(id, res.items, o, ctx).flatMap((r) => r.lines) };
    } finally {
      setLang('zh');
    }
  }
  const has = (lines: string[], re: RegExp) => lines.some((l) => re.test(l));

  it('每一種有解讀規則的分析都讀得到 jmv 的欄位', async () => {
    const cases: Record<string, [AnalysisOptions['slots'], AnalysisOptions['opts'], RegExp[]]> = {
      ttestOneS: [{ vars: ['期中考'] }, { testValue: 60, norm: true }, [/^Result: t\(112\) = 7\.98, p < \.001/, /significantly higher than the test value 60/, /Cohen's d = 0\.75/, /Shapiro-Wilk test is not significant/]],
      ttestIS: [{ vars: ['期中考'], group: ['性別'] }, { norm: true }, [/Levene's test is not significant \(F\(1, 111\) = 0\.24, p = \.623\)/, /^Result: t\(111\) = −1\.69, p = \.095/, /the means of 女 \(M = 68\.70\) and 男 \(M = 65\.59\) do not differ/, /Cohen's d = −0\.32, a small effect/]],
      ttestPS: [{ pairs: [{ i1: '前測', i2: '後測' }] }, { norm: true }, [/^Result: t\(119\) = −5\.29, p < \.001/, /The mean of 後測 \(M = 54\.53\) is significantly higher than the mean of 前測 \(M = 50\.94\)/, /Shapiro-Wilk test is not significant/]],
      anovaOneW: [{ deps: ['期末考'], group: ['及格'] }, { phMethod: 'gamesHowell', norm: true }, [/read the Fisher's row/, /^Result: F\(1, 113\) = 287\.05, p < \.001/, /Highest mean: 及格 \(M = 78\.25\); lowest mean: 不及格 \(M = 58\.94\)/, /Post hoc tests \(Games-Howell\): significant differences between 不及格 – 及格/, /Shapiro-Wilk/]],
      anova: [{ dep: ['期末考'], factors: ['性別', '地區'] }, {}, [/^Effect of 性別: F\(1, 109\) = 0\.06, p = \.806, ηp² = \.001 — not statistically significant/, /^Effect of 性別 × 地區: /]],
      corrMatrix: [{ vars: ['期中考', '期末考', '讀書時數'] }, {}, [/^期中考 and 期末考: r\(106\) = \.68, p < \.001 — a strong positive correlation, statistically significant/, /^期末考 and 讀書時數: /]],
      contTables: [{ rows: ['性別'], cols: ['及格'] }, { exp: true, fisher: true }, [/^Result: χ²\(1, N = 120\) = 0\.27, p = \.604/, /No significant association between 性別 and 及格/, /0 of 4 cells have an expected count below 5/, /Fisher's exact test: p = \.712/, /Cramér's V = \.05, a negligible effect/]],
      linReg: [{ dep: ['期末考'], covs: ['期中考', '讀書時數'], factors: ['性別'] }, { collin: true, durbin: true, norm: true }, [/explains 65\.1% of the variance in 期末考 \(R² = \.65\)/, /F\(3, 104\) = 64\.69, p < \.001 — significant/, /^讀書時數: B = 2\.13, t = 7\.17, p < \.001 — significant\. A one-unit increase in 讀書時數 goes with an increase of 2\.13 in 期末考/, /^性別 \(.*\): B = /, /讀書時數 has the strongest effect \(β = \.48\)/, /every VIF is below 5/, /Durbin-Watson = 2\.14, close to 2/, /residuals can be treated as normal \(|Residuals: /]],
    };
    expect(Object.keys(cases).sort()).toEqual([...INTERPRETED].sort());
    for (const [id, [slots, opts, want]] of Object.entries(cases)) {
      const { lines } = await reading(id, slots, opts);
      for (const re of want) expect(has(lines, re), `${id}: ${re}\n${lines.join('\n')}`).toBe(true);
      expect(lines.filter((l) => /\{\d+\}|NaN|undefined/.test(l)), id).toEqual([]);
    }
  });

  it('只勾選等級相關時改讀 Spearman 或 Kendall；階層迴歸說明加入區塊後的改善', async () => {
    const rho = await reading('corrMatrix', { vars: ['期中考', '期末考'] }, { pearson: false, spearman: true });
    expect(rho.lines[0]).toMatch(/^期中考 and 期末考: ρ = \.69, p < \.001 — a strong positive correlation/);
    const tau = await reading('corrMatrix', { vars: ['期中考', '期末考'] }, { pearson: false, kendall: true });
    expect(tau.lines[0]).toMatch(/^期中考 and 期末考: τ = \.\d\d, p < \.001 — a .* positive correlation/);
    const h = await reading('linReg', { dep: ['期末考'], covs: ['期中考'], covs2: ['讀書時數'] });
    expect(has(h.lines, /Model 1 compared with model 2: ΔR² = \.176, p < \.001 — the added predictors significantly improve/)).toBe(true);
    expect(has(h.lines, /explains 64\.5% of the variance/)).toBe(true);
    expect(has(h.lines, /^讀書時數: B = 2\.14/)).toBe(true);
  });

  it('分割檔案時不做自動解讀；表格裡的名詞對得上名詞解釋', async () => {
    const res = ok(await run('ttestIS', { vars: ['期中考'], group: ['性別'] }));
    const titles = tables(res.items).flatMap((t) => [t.title, ...t.columns.map((c) => c.title)]);
    for (const s of ["Homogeneity of Variances Test (Levene's)", 'p', 'df', 'Statistic', 'Mean difference', 'SE difference', 'Effect Size', 'Mean', 'SD', 'SE', 'N']) {
      expect(titles, s).toContain(s);
      expect(termId(s), s).toBeTruthy();
    }
    await engine.sync({ ...payload(classData()), split: ['地區'] });
    const split = await reading('ttestIS', { vars: ['期中考'], group: ['性別'] });
    expect(split.lines).toEqual([expect.stringMatching(/Split File is on/)]);
    await engine.sync({ ...payload(classData()), split: ['地區'], splitMode: 'compare' });
    const compare = await reading('ttestIS', { vars: ['期中考'], group: ['性別'] });
    expect(compare.lines).toEqual([expect.stringMatching(/Split File is on/)]);
    await engine.sync(payload(classData()));
  });
});
