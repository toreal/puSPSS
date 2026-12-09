// jmv 沒有的分析與資料管理功能的驗證測試。
// 基準：在同一個 R 工作階段直接呼叫 R 的函數（pairwise.t.test、emmeans、lm／add1／drop1、MASS::lda、
// lmerTest::lmer、survival::survfit／survdiff／coxph、hclust），或手算可得的小例子。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSES, ANALYSIS_BY_ID, build, defaultOptions } from '../src/analyses/defs';
import type { AnalysisOptions } from '../src/analyses/types';
import type { RGroup, RItem, RunResult } from '../src/engine/types';
import { hasTranslation } from '../src/results/i18n';
import { NodeWebREngine } from './node-engine';
import { cell, classData, images, num, payload, table, tables, type TestVar } from './helpers';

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
/** 在 R 端取得與分析相同的資料框，欄名改成 v1、v2…，並排除含遺漏值的列 */
const frame = (nums: string[], facs: string[] = []) =>
  '(function() { d <- pu_frame(list(' +
  [...nums.map((n) => bt(n) + ' = "numeric"'), ...facs.map((n) => bt(n) + ' = "factor"')].join(', ') +
  ')); names(d) <- paste0("v", seq_along(d)); d[stats::complete.cases(d), , drop = FALSE] })()';

const data = classData();
const untranslated: string[] = [];
function checkStrings(items: RItem[]) {
  for (const it of items) {
    if (it.type === 'group') checkStrings(it.items);
    else if (it.type === 'table') {
      for (const s of [it.title, ...it.columns.flatMap((c) => [c.title, c.superTitle ?? '']), ...it.notes]) {
        if (s && /[A-Za-z]{3}/.test(s) && !hasTranslation(s) && !data.some((v) => s.includes(v.name)) && !/^ICC = /.test(s)) untranslated.push(s);
      }
    } else if (it.type === 'image' && it.title && !hasTranslation(it.title)) untranslated.push(it.title);
  }
}

beforeAll(async () => {
  await engine.init();
  await engine.sync(payload(data));
});
afterAll(() => engine.close());

describe('事後比較 LSD、Bonferroni、Sidak、Scheffé', () => {
  it('與 pairwise.t.test、emmeans 的結果一致', async () => {
    const res = ok(await run('anovaOneW', { deps: ['期末考'], group: ['地區'] }, { phExtra: ['lsd', 'bonferroni', 'sidak', 'scheffe'] }));
    checkStrings(res.items);
    const d = frame(['期末考'], ['地區']);
    const pw = (adj: string) => R(`local({ d <- ${d}; t <- pairwise.t.test(d$v1, d$v2, p.adjust.method = "${adj}")$p.value; t[lower.tri(t, diag = TRUE)] })`);
    const lsd = await pw('none'), bon = await pw('bonferroni');
    const tl = table(res, 'ph_lsd_期末考'), tb = table(res, 'ph_bonferroni_期末考'), ts = table(res, 'ph_scheffe_期末考'), td = table(res, 'ph_sidak_期末考');
    expect(tl.rows.length).toBe(lsd.length);
    expect(tl.rows.length).toBeGreaterThanOrEqual(3);
    tl.rows.forEach((_, i) => expect(num(tl, i, 'p')).toBeCloseTo(lsd[i], TOL));
    tb.rows.forEach((_, i) => expect(num(tb, i, 'p')).toBeCloseTo(bon[i], TOL));
    const em = (adj: string, what: string) =>
      R(`local({ d <- ${d}; pr <- pairs(emmeans::emmeans(aov(v1 ~ v2, d), "v2"), adjust = "${adj}"); ${what === 'ci' ? 's <- as.data.frame(confint(pr)); c(s$lower.CL, s$upper.CL)' : 's <- as.data.frame(pr); s$' + what} })`);
    const sch = await em('scheffe', 'p.value'), est = await em('scheffe', 'estimate'), sid = await em('sidak', 'p.value'), ci = await em('scheffe', 'ci');
    ts.rows.forEach((_, i) => {
      expect(num(ts, i, 'p')).toBeCloseTo(sch[i], TOL);
      expect(num(ts, i, 'md')).toBeCloseTo(est[i], TOL);
      expect(num(ts, i, 'lower')).toBeCloseTo(ci[i], 4);
      expect(num(ts, i, 'upper')).toBeCloseTo(ci[ts.rows.length + i], 4);
    });
    td.rows.forEach((_, i) => expect(num(td, i, 'p')).toBeCloseTo(sid[i], TOL));
    // jmv 原本的表格仍在
    expect(table(res, 'anova').rows.length).toBeGreaterThan(0);
  });
});

describe('逐步迴歸', () => {
  const xs = ['期中考', '讀書時數', '前測', '後測'];
  const ref = (method: string) => `local({
    d <- ${frame(['期末考', ...xs])}
    scope <- ~ v2 + v3 + v4 + v5
    cur <- if ("${method}" == "backward") lm(v1 ~ v2 + v3 + v4 + v5, d) else lm(v1 ~ 1, d)
    repeat {
      changed <- FALSE
      if ("${method}" != "backward") {
        a <- add1(cur, scope = scope, test = "F"); a <- a[-1, , drop = FALSE]
        if (nrow(a) && min(a[["Pr(>F)"]]) <= 0.05) { cur <- update(cur, as.formula(paste(". ~ . +", rownames(a)[which.min(a[["Pr(>F)"]])]))); changed <- TRUE }
      }
      if ("${method}" != "forward") repeat {
        if (length(coef(cur)) < 2) break
        r <- drop1(cur, test = "F"); r <- r[-1, , drop = FALSE]
        if (max(r[["Pr(>F)"]]) < 0.10) break
        cur <- update(cur, as.formula(paste(". ~ . -", rownames(r)[which.max(r[["Pr(>F)"]])]))); changed <- TRUE
      }
      if (!changed) break
    }
    co <- coef(cur); full <- setNames(rep(NA_real_, 5), c("(Intercept)", "v2", "v3", "v4", "v5")); full[names(co)] <- co
    c(full, summary(cur)$r.squared, summary(cur)$adj.r.squared, summary(cur)$sigma)
  })`;
  for (const method of ['stepwise', 'forward', 'backward']) {
    it(`${method}：最後的模型與以 add1／drop1 的 F 檢定逐步選取的結果一致`, async () => {
      const res = ok(await run('stepReg', { dep: ['期末考'], covs: xs }, { method, ci: true, collin: true }));
      checkStrings(res.items);
      const exp = await engine.evalString(`as.character(jsonlite::toJSON(as.numeric(${ref(method)}), digits = NA, na = "null"))`).then((s) => JSON.parse(s) as (number | null)[]);
      const coef = table(res, 'coef'), sum = table(res, 'summary');
      const last = String(cell(sum, sum.rows.length - 1, 'model'));
      const rows = coef.rows.map((_, i) => i).filter((i) => cell(coef, i, 'model') === last);
      const got: Record<string, number> = {};
      for (const i of rows) got[String(cell(coef, i, 'term'))] = num(coef, i, 'b');
      ['Intercept', ...xs].forEach((name, j) => {
        if (exp[j] !== null) expect(got[name], name).toBeCloseTo(exp[j]!, TOL);
        else expect(got[name], name).toBeUndefined();
      });
      expect(num(sum, sum.rows.length - 1, 'r2')).toBeCloseTo(exp[5]!, TOL);
      expect(num(sum, sum.rows.length - 1, 'r2adj')).toBeCloseTo(exp[6]!, TOL);
      expect(num(sum, sum.rows.length - 1, 'see')).toBeCloseTo(exp[7]!, TOL);
      expect(rows.length).toBeGreaterThan(1);
    });
  }
  it('第一步的 R² 改變量等於 R²，F 改變量等於模型的 F', async () => {
    const res = ok(await run('stepReg', { dep: ['期末考'], covs: xs }, { method: 'forward' }));
    const sum = table(res, 'summary'), an = table(res, 'anova');
    expect(num(sum, 0, 'r2ch')).toBeCloseTo(num(sum, 0, 'r2'), 10);
    expect(num(sum, 0, 'fch')).toBeCloseTo(num(an, 0, 'F'), 8);
  });
  it('共線性統計量：允差等於 1 − R²（該自變數對其他自變數迴歸）', async () => {
    const res = ok(await run('stepReg', { dep: ['期末考'], covs: xs }, { method: 'backward', collin: true }));
    const coef = table(res, 'coef');
    const [tol] = await R(`local({ d <- ${frame(['期末考', ...xs])}; 1 - summary(lm(v2 ~ v3 + v4 + v5, d))$r.squared })`);
    const i = coef.rows.findIndex((_, r) => cell(coef, r, 'model') === '1' && cell(coef, r, 'term') === '期中考');
    expect(num(coef, i, 'tol')).toBeCloseTo(tol, TOL);
    expect(num(coef, i, 'vif')).toBeCloseTo(1 / tol, TOL);
  });
});

describe('區別分析', () => {
  const vs = ['期中考', '期末考', '讀書時數'];
  it('函數係數、Wilks Λ 與分類結果和 MASS::lda、manova 一致', async () => {
    const res = ok(await run('discrim', { group: ['地區'], vars: vs }, { unstd: true, plot: true }));
    checkStrings(res.items);
    const d = frame(vs, ['地區']);
    const sc = await R(`local({ d <- ${d}; as.vector(abs(MASS::lda(v4 ~ v1 + v2 + v3, d)$scaling)) })`); // 典型區別函數與事前機率無關，以 lda 的預設（依各組人數）為基準
    const un = table(res, 'unstd');
    const nf = un.columns.length - 1;
    expect(nf).toBeGreaterThanOrEqual(1);
    for (let j = 0; j < nf; j++) for (let i = 0; i < 3; i++) expect(Math.abs(num(un, i, `f${j + 1}`))).toBeCloseTo(sc[j * 3 + i], TOL);
    const [wl] = await R(`local({ d <- ${d}; summary(manova(cbind(v1, v2, v3) ~ v4, d), test = "Wilks")$stats[1, 2] })`);
    expect(num(table(res, 'wilks'), 0, 'wilks')).toBeCloseTo(wl, TOL);
    const tab = await R(`local({ d <- ${d}; k <- nlevels(d$v4); f <- MASS::lda(v4 ~ v1 + v2 + v3, d, prior = rep(1 / k, k)); as.vector(t(table(d$v4, predict(f)$class))) })`);
    const cl = table(res, 'class');
    const k = cl.rows.length;
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) expect(num(cl, i, `p${j + 1}`)).toBe(tab[i * k + j]);
    expect(ok(res).saved?.map((s) => s.name)).toEqual(['預測組別', '區別分數1']);
    expect(images(res.items).length).toBe(1);
    // 單變量檢定等於各變數的單因子 ANOVA
    const [f1] = await R(`local({ d <- ${d}; summary(aov(v1 ~ v4, d))[[1]][1, "F value"] })`);
    expect(num(table(res, 'univ'), 0, 'F')).toBeCloseTo(f1, TOL);
  });
});

describe('線性混合模型', () => {
  it('固定效果與變異數成分和 lmerTest::lmer 一致', async () => {
    const res = ok(await run('mixed', { dep: ['期末考'], cluster: ['地區'], covs: ['期中考', '讀書時數'], factors: [], slopes: [] }, { ci: true }));
    checkStrings(res.items);
    const d = frame(['期末考', '期中考', '讀書時數'], ['地區']);
    const exp = await R(`local({ d <- ${d}; m <- lmerTest::lmer(v1 ~ v2 + v3 + (1 | v4), d); co <- coef(summary(m)); vc <- as.data.frame(lme4::VarCorr(m)); c(co[, "Estimate"], co[, "Std. Error"], co[, "Pr(>|t|)"], vc$vcov) })`);
    const fx = table(res, 'fixed'), rc = table(res, 'random');
    for (let i = 0; i < 3; i++) {
      expect(num(fx, i, 'b')).toBeCloseTo(exp[i], TOL);
      expect(num(fx, i, 'se')).toBeCloseTo(exp[3 + i], TOL);
      expect(num(fx, i, 'p')).toBeCloseTo(exp[6 + i], TOL);
    }
    expect(num(rc, 0, 'var')).toBeCloseTo(exp[9], TOL);
    expect(num(rc, 1, 'var')).toBeCloseTo(exp[10], TOL);
  });
  it('含類別因子與隨機斜率時可以執行', async () => {
    const res = ok(await run('mixed', { dep: ['期末考'], cluster: ['地區'], covs: [], factors: ['性別'], slopes: ['期中考'] }));
    checkStrings(res.items);
    expect(table(res, 'anova').rows.length).toBe(2);
    expect(table(res, 'random').rows.length).toBe(3);
  });
});

describe('存活分析', () => {
  it('Kaplan-Meier：中位數與 Log Rank 檢定和 survival 套件一致', async () => {
    const res = ok(await run('survKM', { time: ['讀書時數'], status: ['及格'], group: ['性別'] }, { tests: ['logrank', 'breslow', 'tarone'], table: true }));
    checkStrings(res.items);
    const d = frame(['讀書時數', '及格'], ['性別']);
    const [chi, p] = await R(`local({ d <- ${d}; s <- survival::survdiff(survival::Surv(v1, v2 == 1) ~ v3, d); c(s$chisq, 1 - pchisq(s$chisq, 1)) })`);
    const t = table(res, 'tests');
    expect(num(t, 0, 'chi')).toBeCloseTo(chi, TOL);
    expect(num(t, 0, 'p')).toBeCloseTo(p, TOL);
    expect(t.rows.length).toBe(3);
    const med = await R(`local({ d <- ${d}; f <- survival::survfit(survival::Surv(v1, v2 == 1) ~ v3, d); summary(f)$table[, "median"] })`);
    const m = table(res, 'means');
    expect(num(m, 0, 'med')).toBeCloseTo(med[0], TOL);
    expect(num(m, 1, 'med')).toBeCloseTo(med[1], TOL);
    const cs = table(res, 'cases');
    expect(num(cs, 2, 'n')).toBe(num(cs, 0, 'n') + num(cs, 1, 'n'));
    expect(images(res.items).length).toBe(1);
  });
  it('Breslow 檢定：手算例子', async () => {
    // 兩組各 3 人、全部發生事件：A = 1,2,3；B = 4,5,6
    const small: TestVar[] = [
      { name: 't', values: [1, 2, 3, 4, 5, 6] },
      { name: 's', values: [1, 1, 1, 1, 1, 1], measure: 'nominal' },
      { name: 'g', values: [1, 1, 1, 2, 2, 2], measure: 'nominal' },
    ];
    await engine.sync(payload(small));
    const res = ok(await run('survKM', { time: ['t'], status: ['s'], group: ['g'] }, { tests: ['logrank', 'breslow'], plot: false }));
    const [lr] = await R('survival::survdiff(survival::Surv(c(1,2,3,4,5,6), rep(1,6)) ~ c(1,1,1,2,2,2))$chisq');
    expect(num(table(res, 'tests'), 0, 'chi')).toBeCloseTo(lr, TOL);
    // 手算（權數 = 風險人數 n_t）：U = 6(1 − 3/6) + 5(1 − 2/5) + 4(1 − 1/4) = 9
    // V = Σ n_t² · (n_1t n_2t / n_t²) = 3·3 + 2·3 + 1·3 = 18；χ² = 81 / 18 = 4.5
    expect(num(table(res, 'tests'), 1, 'chi')).toBeCloseTo(4.5, 8);
    await engine.sync(payload(data));
  });
  it('Cox 迴歸：係數與 coxph（Breslow 法）一致', async () => {
    const res = ok(await run('survCox', { time: ['讀書時數'], status: ['及格'], covs: ['期中考'], factors: ['性別'] }, { ref: 'first' }));
    checkStrings(res.items);
    const d = frame(['讀書時數', '及格', '期中考'], ['性別']);
    const exp = await R(`local({ d <- ${d}; m <- survival::coxph(survival::Surv(v1, v2 == 1) ~ v3 + v4, d, ties = "breslow"); s <- summary(m); c(coef(m), s$coefficients[, "se(coef)"], s$logtest[["test"]]) })`);
    const co = table(res, 'coef');
    expect(num(co, 0, 'b')).toBeCloseTo(exp[0], TOL);
    expect(num(co, 1, 'b')).toBeCloseTo(exp[1], TOL);
    expect(num(co, 0, 'se')).toBeCloseTo(exp[2], TOL);
    expect(num(co, 0, 'hr')).toBeCloseTo(Math.exp(exp[0]), TOL);
    expect(num(table(res, 'omnibus'), 0, 'chi')).toBeCloseTo(exp[4], TOL);
  });
  it('不分組時只有整體的存活估計，沒有各組比較', async () => {
    const res = ok(await run('survKM', { time: ['讀書時數'], status: ['及格'], group: [] }, { table: true, ciPlot: true }));
    checkStrings(res.items);
    const d = frame(['讀書時數', '及格']);
    const [med, n, ev] = await R(`local({ d <- ${d}; f <- survival::survfit(survival::Surv(v1, v2 == 1) ~ 1, d); t <- summary(f)$table; c(t[["median"]], t[["records"]], t[["events"]]) })`);
    expect(num(table(res, 'means'), 0, 'med')).toBeCloseTo(med, TOL);
    expect(num(table(res, 'cases'), 0, 'n')).toBe(n);
    expect(num(table(res, 'cases'), 0, 'events')).toBe(ev);
    expect(tables(res.items).some((t) => t.name === 'tests')).toBe(false);
    expect(table(res, 'table').rows.length).toBeGreaterThan(5);
    expect(images(res.items).length).toBe(1);
  });
  it('狀態變數沒有任何事件時回報看得懂的錯誤', async () => {
    const res = await run('survKM', { time: ['讀書時數'], status: ['及格'], group: [] }, { event: 9 });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/PU_SURVNOEVENT/);
  });
});

describe('K 平均數：SPSS 的起始中心選法', () => {
  it('手算例子：起始中心、最後中心與各群個數', async () => {
    // 資料 0, 1, 10, 11, 20，分 2 群。依 QUICK CLUSTER 的規則：
    // 起始中心先取前兩筆 (0, 1)；10 比兩中心的距離 (1) 遠，取代較近的 1 → (0, 10)；
    // 11：最近中心 10、次近 0，d(11, 0) = 11 > 10（10 與其他中心的最近距離）→ 取代 10 → (0, 11)；20 同理 → (0, 20)。
    // 迭代後收斂在 {0, 1} 與 {10, 11, 20}，中心 0.5 與 13.667。
    await engine.sync(payload([{ name: 'x', values: [0, 1, 10, 11, 20] }]));
    const res = ok(await run('clusterKM', { vars: ['x'] }, { k: 2, initial: true, history: true, anova: false }));
    checkStrings(res.items);
    const ini = table(res, 'initial'), cen = table(res, 'centers'), sz = table(res, 'sizes');
    expect([num(ini, 0, 'c1'), num(ini, 0, 'c2')]).toEqual([0, 20]);
    expect(num(cen, 0, 'c1')).toBeCloseTo(0.5, 10);
    expect(num(cen, 0, 'c2')).toBeCloseTo(41 / 3, 10);
    expect([num(sz, 0, 'n'), num(sz, 1, 'n')]).toEqual([2, 3]);
    expect(ok(res).saved?.[0].values).toEqual([1, 1, 2, 2, 2]);
    expect(res.warnings).toEqual([]);
    await engine.sync(payload(data));
  });
  it('收斂後每個觀察值都屬於最近的中心，中心是各群的平均數', async () => {
    const vs = ['期中考', '期末考', '讀書時數'];
    const res = ok(await run('clusterKM', { vars: vs }, { k: 3, maxit: 100 }));
    const cl = ok(res).saved![0].values;
    const cols = vs.map((n) => data.find((v) => v.name === n)!.values as (number | null)[]);
    const cen = table(res, 'centers');
    const centers = [1, 2, 3].map((j) => vs.map((_, i) => num(cen, i, `c${j}`)));
    cl.forEach((c, r) => {
      if (c === null) return;
      const d = centers.map((ce) => ce.reduce((s, v, i) => s + (v - (cols[i][r] as number)) ** 2, 0));
      expect(d[c - 1]).toBeCloseTo(Math.min(...d), 8);
    });
    centers.forEach((ce, j) =>
      ce.forEach((v, i) => {
        const x = cols[i].filter((_, r) => cl[r] === j + 1) as number[];
        expect(v).toBeCloseTo(x.reduce((a, b) => a + b, 0) / x.length, 8);
      }),
    );
  });
  it('隨機起始的選項仍與 R 的 kmeans 一致', async () => {
    const vs = ['期中考', '期末考'];
    const res = ok(await run('clusterKM', { vars: vs }, { k: 3, init: 'random' }));
    const [wss] = await R(`local({ d <- ${frame(vs)}; set.seed(20240101); kmeans(d, 3, nstart = 25, iter.max = 100)$tot.withinss })`);
    const members = ok(res).saved![0].values.filter((x) => x !== null).join(',');
    const [mine] = await R(`local({ d <- ${frame(vs)}; cl <- c(${members}); sum(sapply(split(d, cl), function(g) sum(scale(g, scale = FALSE)^2))) })`);
    expect(mine).toBeCloseTo(wss, 6);
  });
});

describe('階層集群：距離量數', () => {
  it('城市街區距離與 hclust(dist(method = "manhattan")) 一致，且可列出全部階段', async () => {
    const vs = ['期中考', '期末考', '讀書時數'];
    const res = ok(await run('clusterH', { vars: vs }, { measure: 'block', method: 'complete', scheduleAll: true }));
    const h = await R(`local({ d <- ${frame(vs)}; hclust(dist(d, method = "manhattan"), "complete")$height })`);
    const sch = table(res, 'schedule');
    expect(sch.rows.length).toBe(h.length);
    expect(h.length).toBeGreaterThan(60);
    sch.rows.forEach((_, i) => expect(num(sch, i, 'coef')).toBeCloseTo(h[i], TOL));
  });
});

describe('小數加權', () => {
  const counts: TestVar[] = [
    { name: '性別', values: [1, 1, 1, 2, 2, 2], measure: 'nominal' },
    { name: '及格', values: [0, 1, 1, 0, 1, 1], measure: 'nominal' },
    { name: '分數', values: [50, 70, 80, 55, 75, 90] },
    { name: 'w', values: [12.4, 13.7, 13.9, 20.3, 7.2, 7.5] },
  ];
  it('只用到類別變數的分析：先加總各儲存格的加權次數再四捨五入（SPSS 交叉表的預設）', async () => {
    await engine.sync({ ...payload(counts), weight: 'w' });
    // 儲存格加權次數 12.4、27.6、20.3、14.7 → 12、28、20、15
    const res = ok(await run('contTables', { rows: ['性別'], cols: ['及格'], layers: [] }));
    expect(res.n).toBe(75);
    const [chi] = await R('chisq.test(matrix(c(12, 28, 20, 15), 2, byrow = TRUE), correct = FALSE)$statistic');
    expect(num(table(res, 'chiSq'), 0, 'value[chiSq]')).toBeCloseTo(chi, TOL);
    expect(res.warnings).toEqual(['PU_WEIGHT_CELLS']);
    // 次數分配只看一個變數：及格 = 0 的加權次數 32.7 → 33；及格 = 1 為 42.3 → 42
    expect(ok(await run('frequencies', { vars: ['及格'] })).n).toBe(75);
  });
  it('用到連續變數的分析：有直接加權版本的以加權值計算，其餘逐筆四捨五入並提示', async () => {
    const res = ok(await run('descriptives', { vars: ['分數'], splitBy: [] }));
    expect(res.warnings).toEqual(['PU_WEIGHT_DIRECT']);
    const [sumw] = await R('sum(pu_column(.pu$weight, "numeric"))');
    expect(res.n).toBeCloseTo(sumw, 8);
    const np = ok(await run('anovaNP', { deps: ['分數'], group: ['性別'] }));
    expect(np.warnings).toContain('PU_WEIGHT_ROUNDED');
    expect(np.n).toBe(12 + 14 + 14 + 20 + 7 + 8);
    await engine.sync(payload(data));
  });
});

describe('分割檔案：比較群組', () => {
  it('欄位相同的表格併成一張，數值與各組分開計算時相同', async () => {
    await engine.sync({ ...payload(data), changed: [], split: ['性別'], splitMode: 'separate' });
    const sep = ok(await run('ttestIS', { vars: ['期末考'], group: ['及格'] }));
    const groups = sep.items.filter((x): x is RGroup => x.type === 'group' && x.name.startsWith('split'));
    await engine.sync({ ...payload(data), changed: [], split: ['性別'], splitMode: 'compare' });
    const cmp = ok(await run('ttestIS', { vars: ['期末考'], group: ['及格'] }));
    const t = table(cmp, 'ttest');
    expect(t.columns[0].name).toBe('pu_split1');
    expect(t.columns[0].title).toBe('性別');
    const each = groups.map((g) => tables(g.items).find((x) => x.name === 'ttest')!);
    expect(t.rows.length).toBe(each.reduce((s, x) => s + x.rows.length, 0));
    let r = 0;
    for (const e of each) {
      for (let i = 0; i < e.rows.length; i++, r++) expect(t.rows[r].slice(1).map((c) => c.v)).toEqual(e.rows[i].map((c) => c.v));
    }
    expect(new Set(t.rows.map((x) => x[0].v)).size).toBe(groups.length);
    expect(t.rows[0][0].f).toBeUndefined();
    expect(t.rows[each[0].rows.length][0].f).toBe(1);
  });
  it('圖表仍依組別分開列出', async () => {
    const ch = ok(await run('chartHist', { x: ['期末考'] }));
    expect(images(ch.items).length).toBe(2);
    expect(ch.items.every((x) => x.type === 'group')).toBe(true);
    await engine.sync({ ...payload(data), changed: [] });
  });
});

describe('聚合與重新架構', () => {
  it('聚合：各組的平均數與個數等於 R 的 tapply', async () => {
    const res = await engine.dataOp({ op: 'aggregate', by: ['地區'], aggs: [{ src: '期末考', fn: 'mean', name: 'm' }, { src: '期末考', fn: 'n', name: 'nv' }, { src: '期末考', fn: 'sd', name: 's' }], count: 'N_BREAK', mode: 'replace' });
    if (!res.ok) throw new Error(res.error);
    const exp = await R('local({ d <- pu_frame(list(' + bt('期末考') + ' = "numeric", ' + bt('地區') + ' = "factor")); c(tapply(d[[1]], d[[2]], mean, na.rm = TRUE), tapply(d[[1]], d[[2]], function(x) sum(!is.na(x))), tapply(d[[1]], d[[2]], sd, na.rm = TRUE), table(d[[2]])) })');
    const k = res.n;
    expect(res.vars.map((v) => v.name)).toEqual(['地區', 'm', 'nv', 's', 'N_BREAK']);
    for (let i = 0; i < k; i++) {
      expect(res.vars[1].values[i]).toBeCloseTo(exp[i], TOL);
      expect(res.vars[2].values[i]).toBe(exp[k + i]);
      expect(res.vars[3].values[i]).toBeCloseTo(exp[2 * k + i], TOL);
      expect(res.vars[4].values[i]).toBe(exp[3 * k + i]);
    }
  });
  it('聚合（加到目前資料）：每一列帶入所屬組別的值', async () => {
    const res = await engine.dataOp({ op: 'aggregate', by: ['性別'], aggs: [{ src: '期中考', fn: 'max', name: 'mx' }], count: null, mode: 'add' });
    if (!res.ok) throw new Error(res.error);
    const sex = data.find((v) => v.name === '性別')!.values, mid = data.find((v) => v.name === '期中考')!.values as (number | null)[];
    expect(res.n).toBe(sex.length);
    sex.forEach((g, i) => {
      const mx = Math.max(...mid.filter((x, j) => sex[j] === g && x !== null).map((x) => x as number));
      expect(res.vars[0].values[i]).toBe(mx);
    });
  });
  it('寬轉長再長轉寬，回到原本的數值', async () => {
    const wide: TestVar[] = [
      { name: 'id', values: [3, 1, 2] },
      { name: '組別', values: ['甲', '乙', '甲'], type: 'text' },
      { name: '前測', values: [10, 20, null] },
      { name: '後測', values: [11, 21, 31] },
      { name: '追蹤', values: [12, null, 32] },
    ];
    await engine.sync(payload(wide));
    const long = await engine.dataOp({ op: 'tolong', keep: ['id', '組別'], stack: ['前測', '後測', '追蹤'], indexName: '時間', valueName: '分數', dropMissing: false });
    if (!long.ok) throw new Error(long.error);
    expect(long.n).toBe(9);
    expect(long.vars.map((v) => v.name)).toEqual(['id', '組別', '時間', '分數']);
    expect(long.vars[2].values).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(long.vars[3].values).toEqual([10, 11, 12, 20, 21, null, null, 31, 32]);
    expect(long.vars[2].valueLabels.map((l) => l.label)).toEqual(['前測', '後測', '追蹤']);
    const dropped = await engine.dataOp({ op: 'tolong', keep: ['id'], stack: ['前測', '後測', '追蹤'], indexName: '時間', valueName: '分數', dropMissing: true });
    expect(dropped.ok && dropped.n).toBe(7);
    await engine.sync(payload(long.vars.map((v) => ({ name: v.name, values: v.values, type: v.type, valueLabels: v.valueLabels }))));
    const back = await engine.dataOp({ op: 'towide', id: ['id'], index: '時間', values: ['分數'], keep: ['組別'] });
    if (!back.ok) throw new Error(back.error);
    expect(back.vars.map((v) => v.name)).toEqual(['id', '組別', '分數.1', '分數.2', '分數.3']);
    expect(back.vars[0].values).toEqual([1, 2, 3]);
    expect(back.vars[1].values).toEqual(['乙', '甲', '甲']);
    expect(back.vars[2].values).toEqual([20, null, 10]);
    expect(back.vars[4].values).toEqual([null, 32, 12]);
    expect(back.vars[2].label).toContain('前測');
    const dup = await engine.dataOp({ op: 'towide', id: ['組別'], index: '時間', values: ['分數'], keep: [] });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toMatch(/PU_WIDEDUP/);
    await engine.sync(payload(data));
  });
});

describe('新增的圖表', () => {
  type Spec = [string, AnalysisOptions['slots'], AnalysisOptions['opts']];
  const specs: Spec[] = [
    ['chartBar', { x: ['地區'], group: ['性別'] }, {}],
    ['chartBar', { x: ['地區'], group: ['性別'] }, { position: 'fill', percent: true }],
    ['chartBar', { x: ['地區'], y: ['期末考'], group: ['性別'] }, { stat: 'mean', error: 'ci' }],
    ['chartLine', { x: ['年級'], y: ['期末考'], group: ['性別'] }, { error: 'se' }],
    ['chartLine', { x: ['年級'] }, { percent: true }],
    ['chartPie', { x: ['地區'] }, {}],
    ['chartScatter', { x: ['期中考'], y: ['期末考'], group: ['性別'] }, { regline: true }],
    ['chartHist', { x: ['期末考'], group: ['性別'] }, { density: true, normal: true }],
    ['chartScatMat', { vars: ['期中考', '期末考', '讀書時數'] }, {}],
    ...(['barx', 'line', 'area', 'pie', 'scatter', 'hist', 'box'] as const).map(
      (type): Spec => [
        'chartBuilder',
        type === 'scatter' ? { x: ['期中考'], y: ['期末考'], group: ['性別'], panel: ['及格'] } : type === 'hist' ? { x: ['期末考'], panel: ['性別'] } : { x: ['地區'], y: ['期末考'], group: ['性別'], panel: ['及格'] },
        { type, stat: type === 'line' ? 'mean' : 'count' },
      ],
    ),
  ];
  specs.forEach(([id, slots, opts], i) => {
    it(`${ANALYSIS_BY_ID[id].title} #${i + 1}`, async () => {
      const res = ok(await run(id, slots, opts));
      const svgs = images(res.items);
      expect(svgs.length).toBe(1);
      expect(svgs[0]).toMatch(/<(path|rect|circle|polyline|line)[ >]/);
      expect(res.n).toBeGreaterThan(50);
    });
  });
  it('需要 Y 變數的統計量沒有指定 Y 時，對話框提示而不送出', () => {
    const def = ANALYSIS_BY_ID.chartBuilder;
    const o = defaultOptions(def);
    o.slots.x = ['地區'];
    o.opts.stat = 'mean';
    expect(build(def, o).kind).toBe('incomplete');
  });
});

describe('翻譯與選單', () => {
  it('新增分析的表格標題、欄位與註解都有中文對照', () => {
    expect([...new Set(untranslated)]).toEqual([]);
  });
  it('新增的分析都在選單上', () => {
    for (const id of ['stepReg', 'discrim', 'mixed', 'survKM', 'survCox']) expect(ANALYSES.find((d) => d.id === id)?.menuLabel, id).toBeTruthy();
  });
});
