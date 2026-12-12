// 說明機制：名詞解釋、分析選擇引導、依結果產生的解讀（以仿照 jmv 輸出的表格測試判讀規則）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSIS_BY_ID, defaultOptions } from '../src/analyses/defs';
import type { AnalysisOptions } from '../src/analyses/types';
import type { RItem, RTable } from '../src/engine/types';
import { CHOOSER, chooserStrings, type ChooserNode } from '../src/help/chooser';
import { GLOSSARY, GLOSSARY_BY_ID, termId } from '../src/help/glossary';
import { INTERPRETED, fnum, fp, fz, interpret } from '../src/help/interpret';
import { setLang } from '../src/i18n';
import zh from '../src/i18n/zh';
import { DEFAULT_FORMAT, toDisplay } from '../src/results/format';

/** 仿照 R 回傳的表格：欄名與 jmv 相同，其餘欄位屬性用不到 */
function tbl(name: string, cols: string[], rows: unknown[][], title = name): RTable {
  return {
    type: 'table',
    name,
    title,
    columns: cols.map((c) => ({ name: c, title: c, superTitle: null, type: 'number', format: '', combineBelow: false })),
    rows: rows.map((r) => r.map((v) => ({ v: v as number | string | null }))),
    notes: [],
  };
}

const ctx = { label: (s: string) => s, term: (s: string) => s };
function read(id: string, items: RItem[], slots: AnalysisOptions['slots'] = {}, opts: AnalysisOptions['opts'] = {}): string[] {
  const o = defaultOptions(ANALYSIS_BY_ID[id]);
  Object.assign(o.slots, slots);
  Object.assign(o.opts, opts);
  return interpret(id, items, o, ctx).flatMap((r) => r.lines);
}
const has = (lines: string[], re: RegExp) => lines.some((l) => re.test(l));

beforeAll(() => setLang('en'));
afterAll(() => setLang('zh'));

describe('統計名詞解釋', () => {
  it('每一則都有中文翻譯，id 不重複，表格原文只對應到一則', () => {
    expect(new Set(GLOSSARY.map((g) => g.id)).size).toBe(GLOSSARY.length);
    expect(GLOSSARY.flatMap((g) => [g.name, g.def]).filter((s) => !(s in zh))).toEqual([]);
    const seen = GLOSSARY.flatMap((g) => g.match ?? []);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('依表格裡的英文原文找到名詞；信賴區間的上下限要有上層標題才算', () => {
    expect(termId('p')).toBe('p');
    expect(termId("Welch's t")).toBe('welch');
    expect(termId('Lower', '95% Confidence Interval')).toBe('ci');
    expect(termId('Lower')).toBeUndefined();
    expect(termId('95% Confidence Interval')).toBe('ci');
    expect(termId('some variable')).toBeUndefined();
    expect(termId('')).toBeUndefined();
    expect(GLOSSARY_BY_ID.ci.name).toBe('Confidence interval');
  });

  it('表格的欄標題、列標籤與表格標題標上可點開的名詞；單一字母的列標籤（可能是變數名稱）不標', () => {
    const t: RTable = {
      type: 'table',
      name: 'eqv',
      title: "Homogeneity of Variances Test (Levene's)",
      columns: [
        { name: 'name', title: '', superTitle: null, type: 'text', format: '', combineBelow: false },
        { name: 'p', title: 'p', superTitle: null, type: 'number', format: 'zto,pvalue', combineBelow: false },
        { name: 'cil', title: 'Lower', superTitle: '95% Confidence Interval', type: 'number', format: '', combineBelow: false },
      ],
      rows: [
        [{ v: "Student's t" }, { v: 0.2 }, { v: 1 }],
        [{ v: 'F' }, { v: 0.3 }, { v: 2 }],
      ],
      notes: [],
    };
    const d = toDisplay(t, DEFAULT_FORMAT);
    expect(d.titleTerm).toBe('levene');
    expect(d.head[1].map((h) => h.term)).toEqual([undefined, 'p', 'ci']);
    expect(d.head[0].map((h) => h.term)).toEqual([undefined, undefined, 'ci']);
    expect(d.body.map((r) => r[0].term)).toEqual(['t', undefined]);
    expect(d.body[0][1].term).toBeUndefined();
  });
});

describe('該用哪一種分析', () => {
  it('每條路都通到存在的分析，所有文字都有中文翻譯', () => {
    const { texts, picks } = chooserStrings();
    expect(picks.filter((id) => !ANALYSIS_BY_ID[id])).toEqual([]);
    expect(texts.filter((s) => !(s in zh))).toEqual([]);
    const check = (n: ChooserNode) => {
      expect(n.options.length).toBeGreaterThan(1);
      for (const o of n.options) {
        // 每個選項不是接下一個問題，就是給出建議
        expect(!!o.next !== !!o.pick?.length).toBe(true);
        if (o.next) check(o.next);
      }
    };
    check(CHOOSER);
    expect(picks).toEqual(expect.arrayContaining(['ttestIS', 'ttestPS', 'anovaOneW', 'corrMatrix', 'contTables', 'linReg']));
  });
});

describe('依結果產生的解讀', () => {
  it('數字依 APA 格式：p 與相關係數不寫小數點前的 0，負號用 −', () => {
    expect(fp(0.0004)).toBe('p < .001');
    expect(fp(0.0312)).toBe('p = .031');
    expect(fp(0.5)).toBe('p = .500');
    expect(fnum(-1.686)).toBe('−1.69');
    expect(fnum(-0.001)).toBe('0.00');
    expect(fz(-0.32)).toBe('−.32');
    expect(fz(1)).toBe('1.00');
  });

  const isCols = (k: string) => [`var[${k}]`, `name[${k}]`, `stat[${k}]`, `df[${k}]`, `p[${k}]`, `md[${k}]`, `esType[${k}]`, `es[${k}]`];
  const isRow = (stat: number, df: number, p: number, d: number) => ['score', 't', stat, df, p, -3.1, "Cohen's d", d];
  const desc = tbl('desc', ['dep', 'group[1]', 'mean[1]', 'group[2]', 'mean[2]'], [['score', 'A', 65.59, 'B', 68.7]]);
  const levene = (p: number) => tbl('eqv', ['name', 'f', 'df', 'df2', 'p'], [['score', 0.24, 1, 111, p]]);

  it('獨立樣本 t 檢定：Levene 不顯著讀 Student、顯著讀 Welch，並依 p 值下結論', () => {
    const tt = tbl('ttest', [...isCols('stud'), ...isCols('welc')], [[...isRow(-1.686, 111, 0.0946, -0.32), ...isRow(-2.4, 97.07, 0.018, -0.52)]]);
    const equal = read('ttestIS', [tt, levene(0.623), desc]);
    expect(equal[0]).toMatch(/Levene's test is not significant \(F\(1, 111\) = 0\.24, p = \.623\).*read the Student's t row/);
    expect(equal[1]).toMatch(/t\(111\) = −1\.69, p = \.095\. Since p ≥ \.05.*cannot be rejected/);
    expect(equal[2]).toBe('On score, the means of B (M = 68.70) and A (M = 65.59) do not differ significantly.');
    expect(has(equal, /Cohen's d = −0\.32, a small effect/)).toBe(true);

    const unequal = read('ttestIS', [tt, levene(0.01), desc]);
    expect(unequal[0]).toMatch(/Levene's test is significant.*read the Welch's t row/);
    expect(unequal[1]).toMatch(/t\(97\.07\) = −2\.40, p = \.018\. Since p < \.05.*reject the null hypothesis/);
    expect(unequal[2]).toBe('On score, B (M = 68.70) is significantly higher than A (M = 65.59).');
    expect(has(unequal, /a medium effect/)).toBe(true);
    expect(has(unequal, /one-tailed/)).toBe(false);
    expect(has(read('ttestIS', [tt, levene(0.01), desc], {}, { hypothesis: 'oneGreater' }), /one-tailed/)).toBe(true);
  });

  it('獨立樣本 t 檢定：該讀的那一列沒有勾選時提醒，並改讀現有的列；沒有 Levene 檢定時讀 Student', () => {
    const only = tbl('ttest', isCols('stud'), [isRow(-2.5, 111, 0.014, -0.47)]);
    const lines = read('ttestIS', [only, levene(0.01)]);
    expect(has(lines, /That row is not in the table/)).toBe(true);
    expect(has(lines, /t\(111\) = −2\.50, p = \.014/)).toBe(true);
    expect(has(lines, /The two means differ significantly/)).toBe(true);
    expect(read('ttestIS', [only])[0]).toMatch(/^Result: t\(111\)/);
  });

  it('單一樣本 t 檢定：與檢定值比較的方向，以及常態性檢定', () => {
    const tt = tbl('ttest', ['var[stud]', 'stat[stud]', 'df[stud]', 'p[stud]', 'md[stud]', 'esType[stud]', 'es[stud]'], [['score', 7.98, 112, 1e-12, 7.35, "Cohen's d", 0.75]]);
    const d = tbl('descriptives', ['name', 'mean'], [['score', 67.35]]);
    const norm = (p: number) => tbl('normality', ['name', 'w', 'p'], [['score', 0.99, p]]);
    const lines = read('ttestOneS', [tt, d, norm(0.57)], {}, { testValue: 60 });
    expect(lines[0]).toMatch(/t\(112\) = 7\.98, p < \.001/);
    expect(lines[1]).toBe('The mean of score (M = 67.35) is significantly higher than the test value 60.');
    expect(has(lines, /Shapiro-Wilk test is not significant \(W = \.99, p = \.570\)/)).toBe(true);
    expect(has(read('ttestOneS', [tt, d, norm(0.01)], {}, { testValue: 60 }), /deviate from a normal distribution.*Wilcoxon/)).toBe(true);
    // 沒有描述統計表時由平均差推得方向
    expect(read('ttestOneS', [tt], {}, { testValue: 80 })[1]).toMatch(/M = 87\.35\) is significantly higher than the test value 80/);
  });

  it('成對樣本 t 檢定：指出哪一次測量較高', () => {
    const tt = tbl('ttest', ['var1[stud]', 'var2[stud]', 'stat[stud]', 'df[stud]', 'p[stud]', 'esType[stud]', 'es[stud]'], [['pre', 'post', -5.29, 119, 5e-7, "Cohen's d", -0.48]]);
    const d = tbl('desc', ['name', 'm'], [['pre', 50.94], ['post', 54.53]]);
    const lines = read('ttestPS', [tt, d]);
    expect(lines[1]).toBe('The mean of post (M = 54.53) is significantly higher than the mean of pre (M = 50.94).');
    expect(has(lines, /a small effect/)).toBe(true);
  });

  it('單因子變異數分析：依 Levene 選 F、列出事後比較有差異的組別', () => {
    const a = tbl('anova', ['dep', 'F[welch]', 'F[fisher]', 'df1[welch]', 'df1[fisher]', 'df2[welch]', 'df2[fisher]', 'p[welch]', 'p[fisher]'], [['score', 9.1, 8.2, 2, 2, 73.03, 110, 0.0003, 0.0005]]);
    const e = tbl('eqv', ['dep', 'F', 'df1', 'df2', 'p'], [['score', 0.07, 2, 110, 0.937]]);
    const d = tbl('desc', ['dep', 'group', 'mean'], [['score', 'North', 60], ['score', 'Central', 70], ['score', 'South', 65]]);
    const ph = tbl('"score"', ['.name[md]', '.name[p]', 'North[md]', 'North[p]', 'Central[md]', 'Central[p]', 'South[md]', 'South[p]'], [['North', 'North', '—', '—', -10, 0.001, -5, 0.2], ['Central', 'Central', '', '', '—', '—', 5, 0.04], ['South', 'South', '', '', '', '', '—', '—']], 'Tukey Post-Hoc Test – score');
    const lines = read('anovaOneW', [a, e, d, ph]);
    expect(lines[0]).toMatch(/read the Fisher's row/);
    expect(lines[1]).toMatch(/F\(2, 110\) = 8\.20, p < \.001/);
    expect(has(lines, /At least one group mean of score differs/)).toBe(true);
    expect(has(lines, /Highest mean: Central \(M = 70\.00\); lowest mean: North \(M = 60\.00\)/)).toBe(true);
    expect(has(lines, /Post hoc tests \(Tukey\): significant differences between North – Central, Central – South\./)).toBe(true);
    // 顯著但沒有做事後比較時提醒
    expect(has(read('anovaOneW', [a, e]), /Choose a post hoc test/)).toBe(true);
    const ns = tbl('anova', ['dep', 'F[fisher]', 'df1[fisher]', 'df2[fisher]', 'p[fisher]'], [['score', 0.19, 2, 110, 0.825]]);
    expect(has(read('anovaOneW', [ns]), /do not differ significantly, so post hoc comparisons are not needed/)).toBe(true);
  });

  it('多因子變異數分析：逐一說明各效果，交互作用顯著時提醒', () => {
    const m = tbl('main', ['name', 'df', 'F', 'p', 'etaSqP'], [['sex', 1, 0.06, 0.806, 0.0006], ['sex:region', 2, 4.4, 0.014, 0.075], ['Residuals', 109, '', '', '']]);
    const lines = read('anova', [m], { dep: ['score'] });
    expect(lines[0]).toBe('Effect of sex: F(1, 109) = 0.06, p = .806, ηp² = .001 — not statistically significant.');
    expect(lines[1]).toMatch(/Effect of sex × region: F\(2, 109\) = 4\.40, p = \.014, ηp² = \.075 — statistically significant/);
    expect(lines[2]).toMatch(/interaction sex × region is significant/);
    expect(has(lines, /Rule of thumb for partial η²/)).toBe(true);
  });

  it('相關：說明每一對的方向、強度與顯著性', () => {
    const m = tbl('matrix', ['.name[r]', '.name[rp]', 'a[r]', 'a[rdf]', 'a[rp]', 'b[r]', 'b[rdf]', 'b[rp]', 'c[r]', 'c[rdf]', 'c[rp]'], [['a', 'a', '—', '—', '—', '', '', '', '', '', ''], ['b', 'b', 0.685, 106, 3e-16, '—', '—', '—', '', '', ''], ['c', 'c', -0.12, 111, 0.21, -0.35, 113, 0.0002, '—', '—', '—']]);
    const lines = read('corrMatrix', [m]);
    expect(lines[0]).toBe('a and b: r(106) = .69, p < .001 — a strong positive correlation, statistically significant.');
    expect(lines[1]).toBe('a and c: r(111) = −.12, p = .210 — not statistically significant.');
    expect(lines[2]).toMatch(/b and c: .* a moderate negative correlation, statistically significant/);
    expect(lines[3]).toMatch(/does not show that one variable causes the other/);
  });

  it('卡方檢定：關聯是否顯著、期望次數的前提、關聯強度', () => {
    const chi = (p: number) => tbl('chiSq', ['value[chiSq]', 'df[chiSq]', 'p[chiSq]', 'p[fisher]', 'value[N]'], [[5.2, 1, p, 0.03, 20]]);
    const freqs = (e: number) => tbl('freqs', ['sex', '1[count]', '1[expected]', '2[count]', '2[expected]', '.total[count]', '.total[exp]'], [['M', 3, e, 7, 6], ['F', 8, 6, 2, 7], ['Total', 11, 11, 9, 9]]);
    const nom = tbl('nom', ['v[cra]'], [[0.42]]);
    const slots = { rows: ['sex'], cols: ['pass'] };
    const lines = read('contTables', [chi(0.023), freqs(4), nom], slots);
    expect(lines[0]).toMatch(/χ²\(1, N = 20\) = 5\.20, p = \.023/);
    expect(lines[1]).toMatch(/^sex and pass are significantly associated/);
    expect(has(lines, /Caution: 1 of 4 cells \(25%\) have an expected count below 5/)).toBe(true);
    expect(has(lines, /report Fisher's exact test instead/)).toBe(true);
    expect(has(lines, /Fisher's exact test: p = \.030\./)).toBe(true);
    expect(has(lines, /Cramér's V = \.42, a medium effect/)).toBe(true);
    const fine = read('contTables', [chi(0.6), freqs(6)], slots);
    expect(fine[1]).toBe('No significant association between sex and pass was found.');
    expect(has(fine, /0 of 4 cells have an expected count below 5/)).toBe(true);
    // 沒有顯示期望次數時提醒勾選
    expect(has(read('contTables', [chi(0.6)], slots), /Tick “Expected counts”/)).toBe(true);
  });

  it('線性迴歸：解釋變異量、各係數的方向、類別自變數、共線性與殘差', () => {
    const fit = tbl('modelFit', ['model', 'r2', 'f', 'df1', 'df2', 'p'], [[1, 0.651, 64.69, 3, 104, 1e-23]]);
    const coef = tbl('coef', ['term', 'est', 't', 'p', 'stdEst'], [['Intercept', 19.73, 4.17, 0.0001, ''], ['mid', 0.536, 6.69, 1e-9, 0.454], ['absent', -2.125, -7.17, 1e-10, -0.481], ['hours', 0.1, 0.5, 0.62, 0.03], ['sex:', '', '', '', ''], ['F – M', 1.2, 1.1, 0.27, '']]);
    const collin = (v: number) => tbl('collin', ['term', 'vif'], [['mid', 1.37], ['absent', v]]);
    const lines = read('linReg', [fit, coef, collin(1.34), tbl('durbin', ['dw'], [[2.14]]), tbl('norm', ['s[sw]', 'p[sw]'], [[0.989, 0.489]])], { dep: ['final'] });
    expect(lines[0]).toBe('The model explains 65.1% of the variance in final (R² = .65).');
    expect(lines[1]).toMatch(/F\(3, 104\) = 64\.69, p < \.001 — significant/);
    expect(has(lines, /^mid: B = 0\.54, t = 6\.69, p < \.001 — significant\. A one-unit increase in mid goes with an increase of 0\.54 in final\./)).toBe(true);
    expect(has(lines, /^absent: .* goes with a decrease of 2\.13 in final\./)).toBe(true);
    expect(has(lines, /^hours: B = 0\.10, t = 0\.50, p = \.620 — not a significant predictor\./)).toBe(true);
    expect(has(lines, /^sex \(F – M\): B = 1\.20, .* no significant difference between these categories/)).toBe(true);
    expect(has(lines, /absent has the strongest effect \(β = −\.48\)/)).toBe(true);
    expect(has(lines, /every VIF is below 5/)).toBe(true);
    expect(has(lines, /Durbin-Watson = 2\.14, close to 2/)).toBe(true);
    expect(has(lines, /residuals can be treated as normal/)).toBe(true);
    expect(has(read('linReg', [fit, coef, collin(12.3)], { dep: ['final'] }), /VIF is above 5 for absent \(12\.30\)/)).toBe(true);
    // 階層迴歸：解讀最後一個模型的係數，並說明加入區塊後的改善
    const comp = tbl('modelComp', ['model1', 'model2', 'r2', 'p'], [[1, 2, 0.176, 1e-10]]);
    const first = tbl('coef', ['term', 'est', 't', 'p'], [['Intercept', 13.1, 2.3, 0.02], ['only', 0.81, 9.68, 1e-16]]);
    const h = read('linReg', [fit, comp, first, coef], { dep: ['final'] });
    expect(has(h, /Model 1 compared with model 2: ΔR² = \.176, p < \.001 — the added predictors significantly improve/)).toBe(true);
    expect(has(h, /^only:/)).toBe(false);
  });

  it('分割檔案時只顯示說明；沒有解讀規則的分析、格式不符的表格都不產生解讀', () => {
    const tt = tbl('ttest', isCols('stud'), [isRow(-2.5, 111, 0.014, -0.47)]);
    expect(read('ttestIS', [{ type: 'group', name: 'split1_0', title: 'g = 1', items: [tt] }])).toEqual([expect.stringMatching(/Split File is on/)]);
    expect(read('ttestIS', [tbl('ttest', ['pu_split1', ...isCols('stud')], [['g', ...isRow(-2.5, 111, 0.014, -0.47)]])])).toHaveLength(1);
    expect(read('descriptives', [tt])).toEqual([]);
    expect(read('ttestIS', [tbl('ttest', ['something'], [[1]])])).toEqual([]);
    expect(read('linReg', [])).toEqual([]);
    expect(INTERPRETED.filter((id) => !ANALYSIS_BY_ID[id])).toEqual([]);
  });

  it('中文介面下每一句都已代入完畢', () => {
    setLang('zh');
    const tt = tbl('ttest', [...isCols('stud'), ...isCols('welc')], [[...isRow(-1.686, 111, 0.0946, -0.32), ...isRow(-2.4, 97.07, 0.018, -0.52)]]);
    const lines = read('ttestIS', [tt, levene(0.01), desc]);
    setLang('en');
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.filter((l) => /\{\d+\}/.test(l) || !/[㐀-鿿]/.test(l))).toEqual([]);
  });
});
