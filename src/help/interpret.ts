// 依實際結果產生的解讀：讀取 R 回傳的表格，用白話說明「這個結果代表什麼」。
// 這裡只讀數字、與慣用的門檻比較（顯著水準 .05、效果量的經驗法則），不做任何統計計算。
import type { AnalysisOptions } from '../analyses/types';
import type { RItem, RTable } from '../engine/types';
import { tx } from '../i18n';

export interface Reading {
  /** 這一段解讀的對象（依變數、變數配對等）；只有一段時可以是空字串 */
  head: string;
  lines: string[];
}

export interface ReadContext {
  /** 變數名稱 → 顯示用的文字（變數標籤） */
  label: (name: string) => string;
  /** 統計名詞 → 表格裡實際顯示的文字 */
  term: (s: string) => string;
}

const ALPHA = 0.05;
const MAX_PAIRS = 12;

// ---------------------------------------------------------------- 數字格式（APA）
const zero = (s: string) => (/^-0(\.0*)?$/.test(s) ? s.slice(1) : s);
/** 一般數值：固定小數位、負號用 − */
export const fnum = (v: number, d = 2) => zero(v.toFixed(d)).replace(/^-/, '−');
/** 不會超過 1 的數值（p、r、η²）：不寫小數點前的 0 */
export const fz = (v: number, d = 2) => fnum(v, d).replace(/^(−?)0\./, '$1.');
export const fp = (p: number) => (p < 0.001 ? 'p < .001' : `p = ${fz(p, 3)}`);
const fdf = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));
const sig = (p: number) => p < ALPHA;

// ---------------------------------------------------------------- 表格讀取
class Tab {
  constructor(readonly t: RTable) {}
  get nrow() {
    return this.t.rows.length;
  }
  has(col: string) {
    return this.t.columns.some((c) => c.name === col);
  }
  raw(row: number, col: string): unknown {
    const i = this.t.columns.findIndex((c) => c.name === col);
    return i < 0 ? null : (this.t.rows[row]?.[i]?.v ?? null);
  }
  num(row: number, col: string): number | null {
    const v = this.raw(row, col);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  str(row: number, col: string): string {
    const v = this.raw(row, col);
    return v === null || v === undefined ? '' : String(v);
  }
  /** 第一個 col 欄等於 value 的列；找不到回傳 -1 */
  find(col: string, value: string): number {
    for (let i = 0; i < this.nrow; i++) if (this.str(i, col) === value) return i;
    return -1;
  }
}

function flatten(items: RItem[]): RTable[] {
  const out: RTable[] = [];
  for (const it of items) {
    if (it.type === 'table') out.push(it);
    else if (it.type === 'group') out.push(...flatten(it.items));
  }
  return out;
}

/** 分割檔案時每一組各有一份表格（或併成一張比較表），欄位與列的對應不同，不做自動解讀 */
function isSplit(items: RItem[]): boolean {
  return items.some((it) => (it.type === 'group' && (/^split\d/.test(it.name) || isSplit(it.items))) || (it.type === 'table' && it.columns.some((c) => c.name.startsWith('pu_split'))));
}

type Tabs = (name: string) => Tab | null;

// ---------------------------------------------------------------- 共用的句子
function decision(stat: string, p: number): string {
  return sig(p)
    ? tx('Result: {0}. Since p < .05, this is statistically significant: reject the null hypothesis.', stat)
    : tx('Result: {0}. Since p ≥ .05, this is not statistically significant: the null hypothesis cannot be rejected (which does not prove it is true).', stat);
}

function sizeLabel(v: number, cuts: [number, number, number]): string {
  const a = Math.abs(v);
  return a < cuts[0] ? tx('a negligible effect') : a < cuts[1] ? tx('a small effect') : a < cuts[2] ? tx('a medium effect') : tx('a large effect');
}

function cohen(type: string, es: number | null): string[] {
  if (es === null || type !== "Cohen's d") return [];
  return [tx("Effect size: Cohen's d = {0}, {1} (rule of thumb: 0.2 small, 0.5 medium, 0.8 large).", fnum(es), sizeLabel(es, [0.2, 0.5, 0.8]))];
}

function normality(p: number | null, w: number | null, alternative: string): string[] {
  if (p === null) return [];
  const stat = w === null ? fp(p) : `W = ${fz(w)}, ${fp(p)}`;
  return [
    sig(p)
      ? tx('Assumption check: the Shapiro-Wilk test is significant ({0}), so the data deviate from a normal distribution. Consider the non-parametric alternative: {1}.', stat, alternative)
      : tx('Assumption check: the Shapiro-Wilk test is not significant ({0}), so a normal distribution can be assumed.', stat),
  ];
}

const ONE_TAILED = () => tx('This is a one-tailed test: the p value only tests the direction stated in the alternative hypothesis.');

/** 依 Levene 檢定決定讀哪一列；keys 依序是 [變異數相等, 變異數不相等, 其他備用…] */
function pickRow(levene: { stat: string; p: number } | null, avail: (key: string) => boolean, keys: string[], names: string[], ctx: ReadContext): { key: string | null; lines: string[] } {
  const lines: string[] = [];
  let want = keys.find(avail) ?? null;
  if (levene) {
    const unequal = sig(levene.p);
    const idx = unequal ? 1 : 0;
    lines.push(
      unequal
        ? tx("Assumption check: Levene's test is significant ({0}), so the variances are not equal — read the {1} row.", levene.stat, ctx.term(names[idx]))
        : tx("Assumption check: Levene's test is not significant ({0}), so equal variances can be assumed — read the {1} row.", levene.stat, ctx.term(names[idx])),
    );
    if (avail(keys[idx])) want = keys[idx];
    else lines.push(tx('That row is not in the table: tick it under “Tests” in the dialog.'));
  }
  return { key: want, lines };
}

// ---------------------------------------------------------------- 單一樣本 t 檢定
function ttestOneS(tabs: Tabs, o: AnalysisOptions, ctx: ReadContext): Reading[] {
  const t = tabs('ttest');
  if (!t) return [];
  const desc = tabs('descriptives');
  const norm = tabs('normality');
  const tv = Number(o.opts.testValue ?? 0);
  const out: Reading[] = [];
  for (let i = 0; i < t.nrow; i++) {
    const key = ['stud', 'wilc'].find((k) => t.num(i, `stat[${k}]`) !== null && t.num(i, `p[${k}]`) !== null);
    if (!key) continue;
    const name = t.str(i, `var[${key}]`);
    const p = t.num(i, `p[${key}]`)!;
    const stat = t.num(i, `stat[${key}]`)!;
    const df = t.num(i, 'df[stud]');
    const lines = [decision(key === 'stud' && df !== null ? `t(${fdf(df)}) = ${fnum(stat)}, ${fp(p)}` : `W = ${fnum(stat, 1)}, ${fp(p)}`, p)];
    const di = desc ? desc.find('name', name) : -1;
    const md = t.num(i, `md[${key}]`);
    const mean = di >= 0 ? desc!.num(di, 'mean') : null;
    const diff = mean !== null ? mean - tv : md;
    const m = mean ?? (md !== null ? tv + md : null);
    if (m !== null && diff !== null) {
      const args = [ctx.label(name), fnum(m), String(tv)] as const;
      lines.push(
        !sig(p)
          ? tx('The mean of {0} (M = {1}) does not differ significantly from the test value {2}.', ...args)
          : diff > 0
            ? tx('The mean of {0} (M = {1}) is significantly higher than the test value {2}.', ...args)
            : tx('The mean of {0} (M = {1}) is significantly lower than the test value {2}.', ...args),
      );
    }
    lines.push(...cohen(t.str(i, `esType[${key}]`), t.num(i, `es[${key}]`)));
    if (o.opts.hypothesis && o.opts.hypothesis !== 'dt') lines.push(ONE_TAILED());
    const ni = norm ? norm.find('name', name) : -1;
    if (ni >= 0) lines.push(...normality(norm!.num(ni, 'p'), norm!.num(ni, 'w'), ctx.term('Wilcoxon signed-rank test')));
    out.push({ head: ctx.label(name), lines });
  }
  return out;
}

// ---------------------------------------------------------------- 獨立樣本 t 檢定
function ttestIS(tabs: Tabs, o: AnalysisOptions, ctx: ReadContext): Reading[] {
  const t = tabs('ttest');
  if (!t) return [];
  const eqv = tabs('eqv');
  const desc = tabs('desc');
  const norm = tabs('norm');
  const out: Reading[] = [];
  for (let i = 0; i < t.nrow; i++) {
    const avail = (k: string) => t.num(i, `stat[${k}]`) !== null && t.num(i, `p[${k}]`) !== null;
    const anyKey = ['stud', 'welc', 'mann'].find(avail);
    if (!anyKey) continue;
    const name = t.str(i, `var[${anyKey}]`);
    const ei = eqv ? eqv.find('name', name) : -1;
    const lp = ei >= 0 ? eqv!.num(ei, 'p') : null;
    const lf = ei >= 0 ? eqv!.num(ei, 'f') : null;
    const levene = lp === null ? null : { p: lp, stat: lf === null ? fp(lp) : `F(${fdf(eqv!.num(ei, 'df') ?? 1)}, ${fdf(eqv!.num(ei, 'df2') ?? 0)}) = ${fnum(lf)}, ${fp(lp)}` };
    const pick = pickRow(levene, avail, ['stud', 'welc', 'mann'], ["Student's t", "Welch's t"], ctx);
    const key = pick.key!;
    const lines = [...pick.lines];
    const p = t.num(i, `p[${key}]`)!;
    const stat = t.num(i, `stat[${key}]`)!;
    const df = t.num(i, `df[${key}]`);
    lines.push(decision(key === 'mann' || df === null ? `U = ${fnum(stat, 1)}, ${fp(p)}` : `t(${fdf(df)}) = ${fnum(stat)}, ${fp(p)}`, p));
    const di = desc ? desc.find('dep', name) : -1;
    const m1 = di >= 0 ? desc!.num(di, 'mean[1]') : null;
    const m2 = di >= 0 ? desc!.num(di, 'mean[2]') : null;
    if (m1 !== null && m2 !== null) {
      const g = [
        { name: desc!.str(di, 'group[1]'), m: m1 },
        { name: desc!.str(di, 'group[2]'), m: m2 },
      ].sort((a, b) => b.m - a.m);
      const args = [ctx.label(name), g[0].name, fnum(g[0].m), g[1].name, fnum(g[1].m)] as const;
      lines.push(sig(p) ? tx('On {0}, {1} (M = {2}) is significantly higher than {3} (M = {4}).', ...args) : tx('On {0}, the means of {1} (M = {2}) and {3} (M = {4}) do not differ significantly.', ...args));
    } else lines.push(sig(p) ? tx('The two means differ significantly.') : tx('The two means do not differ significantly.'));
    lines.push(...cohen(t.str(i, `esType[${key}]`), t.num(i, `es[${key}]`)));
    if (o.opts.hypothesis && o.opts.hypothesis !== 'different') lines.push(ONE_TAILED());
    const ni = norm ? norm.find('name', name) : -1;
    if (ni >= 0) lines.push(...normality(norm!.num(ni, 'p'), norm!.num(ni, 'w'), ctx.term('Mann-Whitney U')));
    out.push({ head: ctx.label(name), lines });
  }
  return out;
}

// ---------------------------------------------------------------- 成對樣本 t 檢定
function ttestPS(tabs: Tabs, o: AnalysisOptions, ctx: ReadContext): Reading[] {
  const t = tabs('ttest');
  if (!t) return [];
  const desc = tabs('desc');
  const norm = tabs('norm');
  const out: Reading[] = [];
  for (let i = 0; i < t.nrow; i++) {
    const key = ['stud', 'wilc'].find((k) => t.num(i, `stat[${k}]`) !== null && t.num(i, `p[${k}]`) !== null);
    if (!key) continue;
    const v1 = t.str(i, `var1[${key}]`);
    const v2 = t.str(i, `var2[${key}]`);
    const p = t.num(i, `p[${key}]`)!;
    const stat = t.num(i, `stat[${key}]`)!;
    const df = t.num(i, 'df[stud]');
    const lines = [decision(key === 'stud' && df !== null ? `t(${fdf(df)}) = ${fnum(stat)}, ${fp(p)}` : `W = ${fnum(stat, 1)}, ${fp(p)}`, p)];
    const d1 = desc ? desc.find('name', v1) : -1;
    const d2 = desc ? desc.find('name', v2) : -1;
    const m1 = d1 >= 0 ? desc!.num(d1, 'm') : null;
    const m2 = d2 >= 0 ? desc!.num(d2, 'm') : null;
    if (m1 !== null && m2 !== null) {
      const g = [
        { name: ctx.label(v1), m: m1 },
        { name: ctx.label(v2), m: m2 },
      ].sort((a, b) => b.m - a.m);
      const args = [g[0].name, fnum(g[0].m), g[1].name, fnum(g[1].m)] as const;
      lines.push(sig(p) ? tx('The mean of {0} (M = {1}) is significantly higher than the mean of {2} (M = {3}).', ...args) : tx('The means of {0} (M = {1}) and {2} (M = {3}) do not differ significantly.', ...args));
    } else lines.push(sig(p) ? tx('The two means differ significantly.') : tx('The two means do not differ significantly.'));
    lines.push(...cohen(t.str(i, `esType[${key}]`), t.num(i, `es[${key}]`)));
    if (o.opts.hypothesis && o.opts.hypothesis !== 'different') lines.push(ONE_TAILED());
    if (norm) for (let k = 0; k < norm.nrow; k++) if (norm.str(k, 'var1') === v1 && norm.str(k, 'var2') === v2) lines.push(...normality(norm.num(k, 'p'), norm.num(k, 'w'), ctx.term('Wilcoxon signed-rank test')));
    out.push({ head: `${ctx.label(v1)} − ${ctx.label(v2)}`, lines });
  }
  return out;
}

// ---------------------------------------------------------------- 單因子變異數分析
function postHoc(all: RTable[], dep: string): { method: string; pairs: string[] } | null {
  for (const raw of all) {
    const m = raw.title.match(/^(.*) Post-Hoc Test – (.*)$/);
    if (!m || m[2] !== dep) continue;
    const t = new Tab(raw);
    const pairs: string[] = [];
    for (const c of raw.columns) {
      if (c.name.startsWith('.') || !c.name.endsWith('[p]')) continue;
      const level = c.name.slice(0, -3);
      for (let i = 0; i < t.nrow; i++) {
        const p = t.num(i, c.name);
        if (p !== null && sig(p)) pairs.push(`${t.str(i, '.name[p]') || t.str(i, '.name[md]')} – ${level}`);
      }
    }
    return { method: m[1], pairs };
  }
  return null;
}

function anovaOneW(tabs: Tabs, _o: AnalysisOptions, ctx: ReadContext, all: RTable[]): Reading[] {
  const t = tabs('anova');
  if (!t) return [];
  const eqv = tabs('eqv');
  const desc = tabs('desc');
  const norm = tabs('norm');
  const out: Reading[] = [];
  for (let i = 0; i < t.nrow; i++) {
    const avail = (k: string) => t.num(i, `F[${k}]`) !== null && t.num(i, `p[${k}]`) !== null;
    if (!avail('fisher') && !avail('welch')) continue;
    const name = t.str(i, 'dep');
    const ei = eqv ? eqv.find('dep', name) : -1;
    const lp = ei >= 0 ? eqv!.num(ei, 'p') : null;
    const lf = ei >= 0 ? eqv!.num(ei, 'F') : null;
    const levene = lp === null ? null : { p: lp, stat: lf === null ? fp(lp) : `F(${fdf(eqv!.num(ei, 'df1') ?? 1)}, ${fdf(eqv!.num(ei, 'df2') ?? 0)}) = ${fnum(lf)}, ${fp(lp)}` };
    const pick = pickRow(levene, avail, ['fisher', 'welch'], ["Fisher's", "Welch's"], ctx);
    const key = pick.key!;
    const lines = [...pick.lines];
    const p = t.num(i, `p[${key}]`)!;
    lines.push(decision(`F(${fdf(t.num(i, `df1[${key}]`) ?? 0)}, ${fdf(t.num(i, `df2[${key}]`) ?? 0)}) = ${fnum(t.num(i, `F[${key}]`)!)}, ${fp(p)}`, p));
    lines.push(
      sig(p)
        ? tx('At least one group mean of {0} differs from the others. The F test does not show which groups differ; the post hoc tests do.', ctx.label(name))
        : tx('The group means of {0} do not differ significantly, so post hoc comparisons are not needed.', ctx.label(name)),
    );
    if (desc) {
      const groups: { name: string; m: number }[] = [];
      for (let k = 0; k < desc.nrow; k++) {
        const m = desc.num(k, 'mean');
        if (desc.str(k, 'dep') === name && m !== null) groups.push({ name: desc.str(k, 'group'), m });
      }
      if (groups.length >= 2) {
        groups.sort((a, b) => b.m - a.m);
        const lo = groups[groups.length - 1];
        lines.push(tx('Highest mean: {0} (M = {1}); lowest mean: {2} (M = {3}).', groups[0].name, fnum(groups[0].m), lo.name, fnum(lo.m)));
      }
    }
    const ph = postHoc(all, name);
    if (ph) lines.push(ph.pairs.length ? tx('Post hoc tests ({0}): significant differences between {1}.', ph.method, ph.pairs.join(tx(', '))) : tx('Post hoc tests ({0}): no pair of groups differs significantly.', ph.method));
    else if (sig(p)) lines.push(tx('Choose a post hoc test in the dialog: Tukey when the variances are equal, Games-Howell when they are not.'));
    const ni = norm ? norm.find('name', name) : -1;
    if (ni >= 0) lines.push(...normality(norm!.num(ni, 'p'), norm!.num(ni, 'w'), ctx.term('Kruskal-Wallis')));
    out.push({ head: ctx.label(name), lines });
  }
  return out;
}

// ---------------------------------------------------------------- 多因子變異數分析
function anova(tabs: Tabs, o: AnalysisOptions, ctx: ReadContext): Reading[] {
  const t = tabs('main');
  if (!t) return [];
  const res = t.find('name', 'Residuals');
  const dfe = res >= 0 ? t.num(res, 'df') : null;
  const lines: string[] = [];
  let anyEta = false;
  for (let i = 0; i < t.nrow; i++) {
    const F = t.num(i, 'F');
    const p = t.num(i, 'p');
    const df = t.num(i, 'df');
    if (F === null || p === null || df === null) continue;
    const parts = t.str(i, 'name').split(/\s*[:✻]\s*/).map((s) => ctx.label(s));
    const name = parts.join(' × ');
    const eta = t.num(i, 'etaSqP');
    if (eta !== null) anyEta = true;
    const stat = `F(${fdf(df)}${dfe === null ? '' : `, ${fdf(dfe)}`}) = ${fnum(F)}, ${fp(p)}${eta === null ? '' : `, ηp² = ${fz(eta, 3)}`}`;
    lines.push(sig(p) ? tx('Effect of {0}: {1} — statistically significant.', name, stat) : tx('Effect of {0}: {1} — not statistically significant.', name, stat));
    if (parts.length > 1 && sig(p)) lines.push(tx('The interaction {0} is significant: the effect of one factor depends on the level of the other, so interpret the main effects with caution.', name));
  }
  if (!lines.length) return [];
  if (anyEta) lines.push(tx('Rule of thumb for partial η²: .01 small, .06 medium, .14 large.'));
  const dep = (o.slots.dep as string[] | undefined)?.[0];
  return [{ head: dep ? ctx.label(dep) : '', lines }];
}

// ---------------------------------------------------------------- 相關
function corrPhrase(r: number): string {
  const a = Math.abs(r);
  if (r >= 0) return a < 0.1 ? tx('a very weak positive correlation') : a < 0.3 ? tx('a weak positive correlation') : a < 0.5 ? tx('a moderate positive correlation') : tx('a strong positive correlation');
  return a < 0.1 ? tx('a very weak negative correlation') : a < 0.3 ? tx('a weak negative correlation') : a < 0.5 ? tx('a moderate negative correlation') : tx('a strong negative correlation');
}

function corrMatrix(tabs: Tabs, o: AnalysisOptions, ctx: ReadContext): Reading[] {
  const t = tabs('matrix');
  if (!t) return [];
  const kind = (['r', 'rho', 'tau'] as const).find((k) => t.has(`.name[${k}]`));
  if (!kind) return [];
  const symbol = { r: 'r', rho: 'ρ', tau: 'τ' }[kind];
  const suffix = `[${kind}]`;
  const vars = t.t.columns.filter((c) => !c.name.startsWith('.') && c.name.endsWith(suffix)).map((c) => c.name.slice(0, -suffix.length));
  const lines: string[] = [];
  let total = 0;
  for (let i = 0; i < t.nrow; i++) {
    const rowVar = t.str(i, `.name[${kind}]`);
    for (const v of vars) {
      const r = t.num(i, `${v}[${kind}]`);
      if (r === null) continue;
      total++;
      if (total > MAX_PAIRS) continue;
      const p = t.num(i, `${v}[${kind}p]`);
      const df = kind === 'r' ? t.num(i, `${v}[rdf]`) : null;
      const stat = `${symbol}${df === null ? '' : `(${fdf(df)})`} = ${fz(r)}${p === null ? '' : `, ${fp(p)}`}`;
      const args = [ctx.label(v), ctx.label(rowVar), stat] as const;
      lines.push(p === null ? tx('{0} and {1}: {2} — {3}.', ...args, corrPhrase(r)) : sig(p) ? tx('{0} and {1}: {2} — {3}, statistically significant.', ...args, corrPhrase(r)) : tx('{0} and {1}: {2} — not statistically significant.', ...args));
    }
  }
  if (!lines.length) return [];
  if (total > MAX_PAIRS) lines.push(tx('Only the first {0} pairs are described here; read the others from the table in the same way.', MAX_PAIRS));
  lines.push(tx('Rule of thumb for the absolute value of a correlation: .1 weak, .3 moderate, .5 strong. A correlation does not show that one variable causes the other.'));
  if (o.opts.hypothesis && o.opts.hypothesis !== 'corr') lines.push(ONE_TAILED());
  return [{ head: '', lines }];
}

// ---------------------------------------------------------------- 卡方獨立性檢定
function contTables(tabs: Tabs, o: AnalysisOptions, ctx: ReadContext): Reading[] {
  const t = tabs('chiSq');
  // 有分層變數時每一層各有一列，欄位對應不同，不做自動解讀
  if (!t || t.nrow !== 1) return [];
  const chi = t.num(0, 'value[chiSq]');
  const p = t.num(0, 'p[chiSq]');
  const fisher = t.num(0, 'p[fisher]');
  const rowVar = ctx.label((o.slots.rows as string[] | undefined)?.[0] ?? '');
  const colVar = ctx.label((o.slots.cols as string[] | undefined)?.[0] ?? '');
  const lines: string[] = [];
  const main = p ?? fisher;
  if (main === null) return [];
  if (chi !== null && p !== null) {
    const n = t.num(0, 'value[N]');
    lines.push(decision(`χ²(${fdf(t.num(0, 'df[chiSq]') ?? 0)}${n === null ? '' : `, N = ${n}`}) = ${fnum(chi)}, ${fp(p)}`, p));
  }
  lines.push(sig(main) ? tx('{0} and {1} are significantly associated: the distribution of {1} differs across the categories of {0}.', rowVar, colVar) : tx('No significant association between {0} and {1} was found.', rowVar, colVar));

  const freqs = tabs('freqs');
  const expCols = freqs ? freqs.t.columns.filter((c) => !c.name.startsWith('.') && c.name.endsWith('[expected]')).map((c) => c.name) : [];
  if (freqs && expCols.length && freqs.nrow > 1) {
    // 最後一列是合計
    let cells = 0;
    let low = 0;
    for (let i = 0; i < freqs.nrow - 1; i++)
      for (const c of expCols) {
        const e = freqs.num(i, c);
        if (e === null) continue;
        cells++;
        if (e < 5) low++;
      }
    if (cells > 0) {
      const pct = Math.round((low / cells) * 100);
      if (low / cells > 0.2) {
        lines.push(tx('Caution: {0} of {1} cells ({2}%) have an expected count below 5, so the χ² test may be unreliable.', low, cells, pct));
        if (cells === 4) lines.push(tx("For a 2×2 table, report Fisher's exact test instead."));
      } else lines.push(tx('Assumption check: {0} of {1} cells have an expected count below 5 (up to 20% is acceptable), so the χ² test is appropriate.', low, cells));
    }
  } else if (chi !== null) lines.push(tx('Tick “Expected counts” in the dialog to check that no more than 20% of the cells have an expected count below 5.'));
  if (fisher !== null) lines.push(tx("Fisher's exact test: {0}.", fp(fisher)));

  const nom = tabs('nom');
  const v = nom ? nom.num(0, 'v[cra]') : null;
  if (v !== null) lines.push(tx("Strength of association: Cramér's V = {0}, {1} (rule of thumb: .1 small, .3 medium, .5 large).", fz(v), sizeLabel(v, [0.1, 0.3, 0.5])));
  return [{ head: '', lines }];
}

// ---------------------------------------------------------------- 線性迴歸
function linReg(tabs: Tabs, o: AnalysisOptions, ctx: ReadContext, all: RTable[]): Reading[] {
  const dep = ctx.label((o.slots.dep as string[] | undefined)?.[0] ?? '');
  const lines: string[] = [];
  const fit = tabs('modelFit');
  if (fit && fit.nrow > 0) {
    const i = fit.nrow - 1;
    const r2 = fit.num(i, 'r2');
    if (r2 !== null) lines.push(tx('The model explains {0}% of the variance in {1} (R² = {2}).', fnum(r2 * 100, 1), dep, fz(r2)));
    const f = fit.num(i, 'f');
    const p = fit.num(i, 'p');
    if (f !== null && p !== null) {
      const stat = `F(${fdf(fit.num(i, 'df1') ?? 0)}, ${fdf(fit.num(i, 'df2') ?? 0)}) = ${fnum(f)}, ${fp(p)}`;
      lines.push(sig(p) ? tx('Overall model test: {0} — significant, so the predictors together predict {1}.', stat, dep) : tx('Overall model test: {0} — not significant, so the model predicts {1} no better than its mean does.', stat, dep));
    }
  }
  const comp = tabs('modelComp');
  if (comp)
    for (let i = 0; i < comp.nrow; i++) {
      const p = comp.num(i, 'p');
      const d = comp.num(i, 'r2');
      if (p === null || d === null) continue;
      const args = [comp.str(i, 'model1'), comp.str(i, 'model2'), fz(d, 3), fp(p)] as const;
      lines.push(sig(p) ? tx('Model {0} compared with model {1}: ΔR² = {2}, {3} — the added predictors significantly improve the model.', ...args) : tx('Model {0} compared with model {1}: ΔR² = {2}, {3} — the added predictors do not significantly improve the model.', ...args));
    }

  // 階層迴歸有多張係數表：解讀最後一個模型
  const coefs = all.filter((t) => t.name === 'coef');
  const coef = coefs.length ? new Tab(coefs[coefs.length - 1]) : null;
  if (coef) {
    let factor = '';
    let predictors = 0;
    let best: { name: string; beta: number } | null = null;
    for (let i = 0; i < coef.nrow; i++) {
      const term = coef.str(i, 'term');
      const est = coef.num(i, 'est');
      if (est === null) {
        // 類別自變數的標題列，例如「性別:」
        factor = /:$/.test(term) ? term.slice(0, -1) : '';
        continue;
      }
      if (term === 'Intercept') continue;
      const p = coef.num(i, 'p');
      if (p === null) continue;
      predictors++;
      const t = coef.num(i, 't');
      const stat = t === null ? fp(p) : `t = ${fnum(t)}, ${fp(p)}`;
      const contrast = factor !== '' && /\s[–-]\s/.test(term);
      if (contrast) {
        const name = `${ctx.label(factor)} (${term})`;
        lines.push(sig(p) ? tx('{0}: B = {1}, {2} — a significant difference between these categories.', name, fnum(est), stat) : tx('{0}: B = {1}, {2} — no significant difference between these categories.', name, fnum(est), stat));
        continue;
      }
      factor = '';
      const name = ctx.label(term);
      if (!sig(p)) lines.push(tx('{0}: B = {1}, {2} — not a significant predictor.', name, fnum(est), stat));
      else if (est >= 0) lines.push(tx('{0}: B = {1}, {2} — significant. A one-unit increase in {0} goes with an increase of {3} in {4}.', name, fnum(est), stat, fnum(Math.abs(est)), dep));
      else lines.push(tx('{0}: B = {1}, {2} — significant. A one-unit increase in {0} goes with a decrease of {3} in {4}.', name, fnum(est), stat, fnum(Math.abs(est)), dep));
      const beta = coef.num(i, 'stdEst');
      if (beta !== null && (!best || Math.abs(beta) > Math.abs(best.beta))) best = { name, beta };
    }
    if (predictors > 1) {
      lines.push(tx('Each coefficient describes one predictor while the other predictors are held constant.'));
      if (best) lines.push(tx('Judging by the standardized coefficients, {0} has the strongest effect (β = {1}).', best.name, fz(best.beta)));
    }
  }

  const collin = tabs('collin');
  if (collin) {
    const high: string[] = [];
    let any = false;
    for (let i = 0; i < collin.nrow; i++) {
      const vif = collin.num(i, 'vif');
      if (vif === null) continue;
      any = true;
      if (vif > 5) high.push(`${ctx.label(collin.str(i, 'term'))} (${fnum(vif)})`);
    }
    if (high.length) lines.push(tx('Collinearity: VIF is above 5 for {0} (above 10 is severe). These predictors overlap, which makes their coefficients unstable.', high.join(tx(', '))));
    else if (any) lines.push(tx('Collinearity: every VIF is below 5, so multicollinearity is not a concern.'));
  }
  const durbin = tabs('durbin');
  const dw = durbin ? durbin.num(0, 'dw') : null;
  if (dw !== null)
    lines.push(dw >= 1.5 && dw <= 2.5 ? tx('Durbin-Watson = {0}, close to 2: no sign that the residuals are autocorrelated.', fnum(dw)) : tx('Durbin-Watson = {0}, far from 2: the residuals may be autocorrelated.', fnum(dw)));
  const norm = tabs('norm');
  const np = norm ? norm.num(0, 'p[sw]') : null;
  if (np !== null) {
    const w = norm!.num(0, 's[sw]');
    const stat = w === null ? fp(np) : `W = ${fz(w)}, ${fp(np)}`;
    lines.push(sig(np) ? tx('Residuals: the Shapiro-Wilk test is significant ({0}), so the residuals deviate from a normal distribution.', stat) : tx('Residuals: the Shapiro-Wilk test is not significant ({0}), so the residuals can be treated as normal.', stat));
  }
  return lines.length ? [{ head: dep, lines }] : [];
}

// ---------------------------------------------------------------- 入口
type Reader = (tabs: Tabs, o: AnalysisOptions, ctx: ReadContext, all: RTable[]) => Reading[];

const READERS: Record<string, Reader> = { ttestOneS, ttestIS, ttestPS, anovaOneW, anova, corrMatrix, contTables, linReg };

/** 有依結果產生解讀的分析 */
export const INTERPRETED = Object.keys(READERS);

/** 分割檔案時不做自動解讀的說明 */
export const SPLIT_NOTE = () => tx('The automatic reading is not available while Split File is on; read each group from the tables.');

export function interpret(defId: string, items: RItem[], options: AnalysisOptions, ctx: ReadContext): Reading[] {
  const reader = READERS[defId];
  if (!reader) return [];
  if (isSplit(items)) return [{ head: '', lines: [SPLIT_NOTE()] }];
  const all = flatten(items);
  const tabs: Tabs = (name) => {
    const t = all.find((x) => x.name === name);
    return t ? new Tab(t) : null;
  };
  try {
    return reader(tabs, options, ctx, all).filter((r) => r.lines.length > 0);
  } catch {
    // 表格的格式與預期不同時寧可不顯示解讀，也不要讓結果畫面出錯
    return [];
  }
}
