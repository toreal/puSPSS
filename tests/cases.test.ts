// 加權觀察值、分割檔案與集群分析的驗證測試。
// 基準：(1) 手算可得的小例子；(2) 在同一個 R 工作階段直接呼叫 chisq.test、kmeans、hclust、aov 的結果。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSIS_BY_ID, build, defaultOptions } from '../src/analyses/defs';
import type { AnalysisOptions } from '../src/analyses/types';
import type { RGroup, RunResult } from '../src/engine/types';
import { hasTranslation } from '../src/results/i18n';
import { NodeWebREngine } from './node-engine';
import { cell, classData, images, num, payload, table, tables, type TestVar } from './helpers';

const engine = new NodeWebREngine();
const TOL = 5;
const R = (code: string) => engine.evalNumbers(code);

async function run(id: string, slots: AnalysisOptions['slots'], opts: AnalysisOptions['opts'] = {}): Promise<RunResult> {
  const def = ANALYSIS_BY_ID[id];
  const o = defaultOptions(def);
  o.slots = slots;
  Object.assign(o.opts, opts);
  const b = build(def, o);
  if (b.kind === 'incomplete') throw new Error(b.message);
  return b.kind === 'jmv' ? engine.run(b.req) : engine.chart(b.spec);
}

function ok(res: RunResult) {
  if (!res.ok) throw new Error('analysis failed: ' + res.error);
  return res;
}
const groups = (res: RunResult) => ok(res).items.filter((x): x is RGroup => x.type === 'group' && x.name.startsWith('split'));

const data = classData();
const colOf = (name: string) => data.find((v) => v.name === name)!.values;

beforeAll(async () => {
  await engine.init();
});
afterAll(() => engine.close());

describe('加權觀察值', () => {
  const counts: TestVar[] = [
    { name: '性別', values: [1, 1, 2, 2], measure: 'nominal', valueLabels: [{ value: 1, label: '男' }, { value: 2, label: '女' }] },
    { name: '及格', values: [0, 1, 0, 1], measure: 'nominal' },
    { name: '人數', values: [12, 28, 20, 15] },
  ];

  it('彙總次數表加權後的卡方檢定，等於以原始次數表計算', async () => {
    await engine.sync({ ...payload(counts), weight: '人數' });
    const res = ok(await run('contTables', { rows: ['性別'], cols: ['及格'], layers: [] }));
    expect(res.n).toBe(75);
    const [chi, p] = await R('local({ t <- chisq.test(matrix(c(12, 28, 20, 15), 2, byrow = TRUE), correct = FALSE); c(t$statistic, t$p.value) })');
    const t = table(res, 'chiSq');
    expect(num(t, 0, 'value[chiSq]')).toBeCloseTo(chi, TOL);
    expect(num(t, 0, 'p[chiSq]')).toBeCloseTo(p, TOL);
    expect(num(t, 0, 'value[N]')).toBe(75);
    expect(res.warnings).toEqual([]);
  });

  it('未加權時每一列只算一次', async () => {
    await engine.sync({ ...payload(counts), changed: [] });
    expect(ok(await run('contTables', { rows: ['性別'], cols: ['及格'], layers: [] })).n).toBe(4);
  });

  it('加權值為遺漏值、0 或負數的觀察值不納入；有小數時，有直接加權版本的分析以加權值計算，其餘四捨五入並提示', async () => {
    const vars: TestVar[] = [
      { name: 'y', values: [1, 2, 3, 4, 5] },
      { name: 'z', values: [2, 1, 4, 3, 5] },
      { name: 'w', values: [2, 0, 3.6, null, -1] },
    ];
    await engine.sync({ ...payload(vars), weight: 'w' });
    const res = ok(await run('descriptives', { vars: ['y'], splitBy: [] }));
    expect(res.n).toBeCloseTo(5.6, 10);
    const t = table(res, 'descriptives');
    expect(num(t, 0, 'n')).toBeCloseTo(5.6, 10);
    expect(num(t, 0, 'mean')).toBeCloseTo((2 * 1 + 3.6 * 3) / 5.6, 10);
    expect(res.warnings).toEqual(['PU_WEIGHT_DIRECT']);
    // 信度分析沒有直接加權的版本：2 + round(3.6) = 6 個觀察值
    const rel = await run('reliability', { vars: ['y', 'z'], revItems: [] });
    if (rel.ok) {
      expect(rel.n).toBe(6);
      expect(rel.warnings).toContain('PU_WEIGHT_ROUNDED');
    }
  });

  it('加權同時套用篩選；圖表也使用加權後的資料', async () => {
    await engine.sync({ ...payload(counts), filter: [true, true, true, false], weight: '人數' });
    expect(ok(await run('frequencies', { vars: ['性別'] })).n).toBe(60);
    const chart = ok(await run('chartBar', { x: ['性別'] }));
    expect(chart.n).toBe(60);
    expect(images(chart.items).length).toBe(1);
  });

  it('加權變數不是數值、或加權後筆數過多時回報錯誤', async () => {
    await engine.sync({ ...payload([{ name: 'y', values: [1, 2] }, { name: 'w', values: [9e5, 9e5] }]), weight: 'w' });
    const big = await run('descriptives', { vars: ['y'], splitBy: [] });
    expect(!big.ok && big.error).toContain('PU_WEIGHTBIG');
    await engine.sync({ ...payload([{ name: 'y', values: [1, 2] }, { name: 'w', values: ['a', 'b'] }]), weight: 'w' });
    const bad = await run('descriptives', { vars: ['y'], splitBy: [] });
    expect(!bad.ok && bad.error).toContain('PU_NOTNUM');
  });
});

describe('分割檔案', () => {
  const gender = colOf('性別') as number[];
  const hours = colOf('讀書時數') as (number | null)[];
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

  it('每一組各做一次分析，結果等於只分析該組的觀察值', async () => {
    await engine.sync({ ...payload(data), split: ['性別'] });
    const res = ok(await run('descriptives', { vars: ['讀書時數'], splitBy: [] }));
    const gs = groups(res);
    expect(gs.map((g) => g.title)).toEqual(['性別 = 男', '性別 = 女']);
    [1, 2].forEach((code, k) => {
      const sub = hours.filter((x, i): x is number => gender[i] === code && x !== null);
      const t = tables(gs[k].items).find((x) => x.name === 'descriptives')!;
      expect(num(t, 0, '讀書時數[n]')).toBe(sub.length);
      expect(num(t, 0, '讀書時數[mean]')).toBeCloseTo(mean(sub), 10);
    });
    expect(res.n).toBe(gender.filter((x) => x !== null).length);
  });

  it('兩個分組變數：組別為各類別的組合，沒有觀察值的組合不列出', async () => {
    await engine.sync({ ...payload(data), changed: [], split: ['性別', '地區'] });
    const gs = groups(await run('frequencies', { vars: ['及格'] }));
    const combos = new Set(gender.map((g, i) => `${g}|${colOf('地區')[i]}`).filter((s) => !s.includes('null')));
    expect(gs.length).toBe(combos.size);
    expect(gs[0].title).toMatch(/^性別 = 男，地區 = /);
  });

  it('圖表也依組別各畫一張', async () => {
    await engine.sync({ ...payload(data), changed: [], split: ['性別'] });
    const res = ok(await run('chartHist', { x: ['期中考'] }));
    expect(groups(res).length).toBe(2);
    expect(images(res.items).length).toBe(2);
  });

  it('某一組無法分析時只有該組顯示錯誤，其他組照常', async () => {
    const vars: TestVar[] = [
      { name: 'g', values: ['A', 'A', 'A', 'A', 'A', 'A', 'B', 'B', 'B', null] },
      { name: 'sex', values: [1, 1, 1, 2, 2, 2, 1, 1, 1, 1], measure: 'nominal' },
      { name: 'y', values: [3, 5, 4, 8, 9, 7, 1, 2, 3, 4] },
    ];
    await engine.sync({ ...payload(vars), split: ['g'] });
    const res = ok(await run('ttestIS', { vars: ['y'], group: ['sex'] }));
    const gs = groups(res);
    expect(gs.map((g) => g.title)).toEqual(['g = A', 'g = B']);
    expect(tables(gs[0].items).some((t) => t.name === 'ttest')).toBe(true);
    expect(gs[1].items).toMatchObject([{ type: 'text', name: 'pu_error' }]);
    expect(res.n).toBe(6); // 分組變數為遺漏值的觀察值、以及失敗的組別不計入
  });

  it('分割與加權、篩選可以同時使用', async () => {
    const vars: TestVar[] = [
      { name: 'g', values: ['A', 'A', 'B', 'B', 'B'] },
      { name: 'y', values: [1, 3, 10, 20, 99] },
      { name: 'w', values: [1, 3, 2, 2, 5] },
    ];
    await engine.sync({ ...payload(vars), split: ['g'], weight: 'w', filter: [true, true, true, true, false] });
    const gs = groups(await run('descriptives', { vars: ['y'], splitBy: [] }));
    const m = gs.map((g) => num(tables(g.items)[0], 0, 'y[mean]'));
    expect(m[0]).toBeCloseTo((1 + 3 * 3) / 4, 10);
    expect(m[1]).toBeCloseTo(15, 10);
  });

  it('解除分割後恢復成單一結果', async () => {
    await engine.sync({ ...payload(data), split: [] });
    const res = ok(await run('descriptives', { vars: ['讀書時數'], splitBy: [] }));
    expect(groups(res).length).toBe(0);
    expect(res.n).toBe(120);
  });
});

describe('集群分析', () => {
  const VARS = ['期中考', '期末考', '讀書時數'];
  const X = `local({ x <- cbind(${VARS.map((v) => `pu_column('${v}', 'numeric')`).join(', ')}); x[complete.cases(x), , drop = FALSE] })`;

  beforeAll(async () => {
    await engine.sync(payload(data));
  });

  it('K 平均數：集群大小、中心與 ANOVA 與直接呼叫 kmeans 一致', async () => {
    // 與 R 的 kmeans 比對時採「多次隨機起始」；預設的 SPSS 起始法另在 extra.test.ts 驗證
    const res = ok(await run('clusterKM', { vars: VARS }, { k: 3, dist: true, init: 'random' }));
    const base = `local({ x <- ${X}; set.seed(20240101); km <- kmeans(x, 3, nstart = 25, iter.max = 100); o <- order(km$centers[, 1]); `;
    const size = await R(`${base} km$size[o] })`);
    const centers = await R(`${base} as.vector(km$centers[o, ]) })`);
    const f = await R(`${base} sapply(1:3, function(j) summary(aov(x[, j] ~ factor(km$cluster)))[[1]][1, c('F value', 'Pr(>F)')]) })`);
    const sizes = table(res, 'sizes');
    expect([0, 1, 2].map((i) => num(sizes, i, 'n'))).toEqual(size);
    expect(cell(sizes, 3, 'cluster')).toBe('Valid');
    expect(num(sizes, 3, 'n')).toBe(size.reduce((s, x) => s + x, 0));
    const ct = table(res, 'centers');
    VARS.forEach((v, i) => {
      expect(cell(ct, i, 'var')).toBe(v);
      [0, 1, 2].forEach((j) => expect(num(ct, i, `c${j + 1}`)).toBeCloseTo(centers[i * 3 + j], TOL));
    });
    const an = table(res, 'anova');
    [0, 1, 2].forEach((j) => {
      expect(num(an, j, 'F')).toBeCloseTo(f[j * 2], 4);
      expect(num(an, j, 'p')).toBeCloseTo(f[j * 2 + 1], TOL);
      expect(num(an, j, 'df1')).toBe(2);
    });
    const [d12] = await R(`${base} as.matrix(dist(km$centers[o, ]))[1, 2] })`);
    expect(num(table(res, 'dist'), 0, 'c2')).toBeCloseTo(d12, TOL);
  });

  it('K 平均數：重複執行結果相同；標準化後中心為 Z 分數', async () => {
    const a = ok(await run('clusterKM', { vars: VARS }, { k: 4 }));
    const b = ok(await run('clusterKM', { vars: VARS }, { k: 4 }));
    expect(a.saved).toEqual(b.saved);
    const z = ok(await run('clusterKM', { vars: VARS }, { k: 2, standardize: true, plot: true }));
    const ct = table(z, 'centers');
    const sizes = table(z, 'sizes');
    // 標準化後各變數的總平均為 0：以集群大小加權的中心平均應為 0
    const w = (num(ct, 0, 'c1') * num(sizes, 0, 'n') + num(ct, 0, 'c2') * num(sizes, 1, 'n')) / num(sizes, 2, 'n');
    expect(w).toBeCloseTo(0, 8);
    expect(ct.notes.length).toBe(1);
    expect(images(z.items).length).toBe(1);
  });

  it('集群成員與資料列對齊：遺漏值與被篩選掉的列為 null', async () => {
    const res = ok(await run('clusterKM', { vars: VARS }, { k: 3 }));
    const sv = res.saved![0];
    expect(sv.name).toBe('集群');
    expect(sv.values.length).toBe(120);
    const valid = await R(`local({ x <- cbind(${VARS.map((v) => `pu_column('${v}', 'numeric')`).join(', ')}); as.numeric(complete.cases(x)) })`);
    sv.values.forEach((v, i) => expect(v === null, `row ${i}`).toBe(valid[i] === 0));
    const sizes = table(res, 'sizes');
    [1, 2, 3].forEach((c) => expect(sv.values.filter((v) => v === c).length).toBe(num(sizes, c - 1, 'n')));
    expect(num(sizes, 4, 'n')).toBe(valid.filter((v) => v === 0).length);

    const mask = (colOf('性別') as number[]).map((g) => g === 1);
    await engine.sync({ ...payload(data), changed: [], filter: mask });
    const f = ok(await run('clusterKM', { vars: VARS }, { k: 2 }));
    f.saved![0].values.forEach((v, i) => expect(v === null).toBe(!mask[i] || valid[i] === 0));
    await engine.sync({ ...payload(data), changed: [], filter: null });
  });

  it('階層集群：係數、集群大小與直接呼叫 hclust 一致；Ward 法最後的係數等於總平方和', async () => {
    const avg = ok(await run('clusterH', { vars: VARS }, { method: 'average', k: 3 }));
    const h = await R(`local({ x <- ${X}; hc <- hclust(dist(x)^2, 'average'); c(tail(hc$height, 30), sort(table(cutree(hc, 3)))) })`);
    const sch = table(avg, 'schedule');
    expect(sch.rows.length).toBe(30); // 階段超過 60 個時只列最後 30 個
    expect(sch.notes.length).toBe(1);
    sch.rows.forEach((_, i) => expect(num(sch, i, 'coef')).toBeCloseTo(h[i], 4));
    expect(num(sch, 29, 'next')).toBe(0);
    const sizes = table(avg, 'sizes');
    expect([0, 1, 2].map((i) => num(sizes, i, 'n')).sort((a, b) => a - b)).toEqual(h.slice(30));
    expect(images(avg.items).length).toBe(1);
    expect(avg.saved![0].values.filter((v) => v !== null).length).toBe(num(sizes, 3, 'n'));

    const ward = ok(await run('clusterH', { vars: VARS }, { method: 'ward', k: 2, dendPlot: false }));
    const [tss] = await R(`local({ x <- ${X}; sum(scale(x, scale = FALSE)^2) })`);
    const ws = table(ward, 'schedule');
    expect(num(ws, ws.rows.length - 1, 'coef')).toBeCloseTo(tss, 4);
    expect(images(ward.items).length).toBe(0);
    // 分成 2 群時的組內平方和 = 倒數第二個階段的係數
    const wm = table(ward, 'means');
    expect(wm.columns.length).toBe(3);
    const [wss2] = await R(`local({ x <- ${X}; cl <- cutree(hclust(dist(x)^2, 'ward.D'), 2); sum(sapply(1:2, function(j) sum(scale(x[cl == j, , drop = FALSE], scale = FALSE)^2))) })`);
    expect(num(ws, ws.rows.length - 2, 'coef')).toBeCloseTo(wss2, 4);
  });

  it('階層集群：群數凝聚過程（手算例）', async () => {
    // 一維資料 1, 2, 6, 7, 20（第 2 列為遺漏值，觀察值編號仍採資料列號）
    await engine.sync(payload([{ name: 'x', values: [1, null, 2, 6, 7, 20], measure: 'continuous' }]));
    const res = ok(await run('clusterH', { vars: ['x'] }, { method: 'single', k: 2 }));
    const t = table(res, 'schedule');
    const rows = t.rows.map((_, i) => ['stage', 'c1', 'c2', 'coef', 'f1', 'f2', 'next'].map((c) => num(t, i, c)));
    expect(rows).toEqual([
      [1, 1, 3, 1, 0, 0, 3],
      [2, 4, 5, 1, 0, 0, 3],
      [3, 1, 4, 16, 1, 2, 4],
      [4, 1, 6, 169, 3, 0, 0],
    ]);
    expect(res.saved![0].values).toEqual([1, null, 1, 1, 1, 2]);
    const sizes = table(res, 'sizes');
    expect([num(sizes, 0, 'n'), num(sizes, 1, 'n'), num(sizes, 3, 'n')]).toEqual([4, 1, 1]);
  });

  it('觀察值太少時回報錯誤；表格標題都有中文翻譯', async () => {
    await engine.sync(payload([{ name: 'x', values: [1, 1, 1, 2], measure: 'continuous' }]));
    const few = await run('clusterKM', { vars: ['x'] }, { k: 3 });
    expect(!few.ok && few.error).toContain('PU_CLUSTFEW');
    await engine.sync(payload(data));
    for (const id of ['clusterKM', 'clusterH']) {
      const res = ok(await run(id, { vars: VARS }, { dist: true }));
      expect(hasTranslation(res.title!), res.title).toBe(true);
      for (const t of tables(res.items)) {
        expect(hasTranslation(t.title), t.title).toBe(true);
        for (const n of t.notes) expect(hasTranslation(n), n).toBe(true);
        for (const c of t.columns) if (c.title && !/^\d+$|^[FNp]$|^df$/.test(c.title)) expect(hasTranslation(c.title), c.title).toBe(true);
      }
    }
  });

  it('分割檔案時每一組各自分群，集群成員合併回同一個變數', async () => {
    await engine.sync({ ...payload(data), changed: [], split: ['性別'] });
    const res = ok(await run('clusterKM', { vars: VARS }, { k: 2 }));
    expect(groups(res).length).toBe(2);
    const total = groups(res).reduce((s, g) => s + num(tables(g.items).find((t) => t.name === 'sizes')!, 2, 'n'), 0);
    expect(res.saved!.length).toBe(1);
    expect(res.saved![0].values.filter((v) => v !== null).length).toBe(total);
    await engine.sync({ ...payload(data), changed: [], split: [] });
  });
});
