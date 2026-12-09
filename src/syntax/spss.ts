// SPSS 語法（.sps）的子集：把常用指令轉成本系統的資料設定與分析。
// 只做「解析」，不做任何統計計算；解析結果交給 run.ts 套用到 Store。
import type { AnalysisOptions, SlotValue } from '../analyses/types';
import type { RecodeRule } from '../data/model';
import { expandSyntax, splitCommands, type RawCommand } from './expand';

export interface VarInfo {
  name: string;
  numeric: boolean;
  nominal: boolean;
}

export type Action =
  | { t: 'analysis'; defId: string; slots: Record<string, SlotValue>; opts: AnalysisOptions['opts'] }
  | { t: 'split'; vars: string[]; mode: 'separate' | 'compare' }
  | { t: 'weight'; name: string | null }
  | { t: 'filter'; expr: string | null; /** SELECT IF：與目前的篩選條件同時成立（累加） */ and?: boolean }
  | { t: 'sort'; keys: { name: string; desc: boolean }[] }
  | { t: 'compute'; name: string; expr: string; /** IF 指令的條件：只有條件成立的觀察值才會被指定新值 */ cond?: string }
  | { t: 'recode'; sources: string[]; rules: RecodeRule[]; into: string[] }
  | { t: 'text'; text: string }
  | { t: 'doif'; branches: { cond: string | null; body: Action[] }[] }
  | { t: 'loop'; index?: { name: string; from: number; to: string; by: number }; whileCond?: string; untilCond?: string; body: Action[] }
  | { t: 'break' }
  | { t: 'temporary' }
  | { t: 'aggregate'; by: string[]; aggs: { src: string; fn: string; name: string }[]; count: string | null; mode: 'replace' | 'add' }
  | { t: 'tolong'; stacks: { name: string; vars: string[] }[]; indexName: string; keep: string[] | null; dropMissing: boolean }
  | { t: 'towide'; id: string[]; index: string; drop: string[] }
  | { t: 'transpose'; vars: string[]; names: string | null }
  | { t: 'noop' };

export interface ParsedCommand {
  /** 指令在原始語法中的起始行（從 1 起算） */
  line: number;
  /** 指令的前幾個字，用於訊息 */
  head: string;
  actions: Action[];
  error?: string;
  /** 被忽略的子指令等提示 */
  notes: string[];
}

export class SyntaxError2 extends Error {}
const fail = (msg: string): never => {
  throw new SyntaxError2(msg);
};

interface Tok {
  k: 'word' | 'num' | 'str' | 'sym';
  v: string;
}

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  const re = /'([^']*)'|"([^"]*)"|([()=/,])|([^\s()=/,'"]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[1] !== undefined || m[2] !== undefined) out.push({ k: 'str', v: m[1] ?? m[2] });
    else if (m[3]) out.push({ k: 'sym', v: m[3] });
    else out.push({ k: /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(m[4]) ? 'num' : 'word', v: m[4] });
  }
  return out;
}

const up = (t: Tok | undefined) => (t && t.k === 'word' ? t.v.toUpperCase() : '');
const isSym = (t: Tok | undefined, v: string) => !!t && t.k === 'sym' && t.v === v;

interface Sub {
  name: string;
  /** 子指令名稱的原始寫法（AGGREGATE 的目標變數名稱需要保留大小寫） */
  orig?: string;
  toks: Tok[];
}

/** 以 '/' 切成子指令；第一段（指令名稱之後、第一個 '/' 之前）的名稱為空字串 */
function subcommands(toks: Tok[]): Sub[] {
  const subs: Sub[] = [{ name: '', toks: [] }];
  let depth = 0;
  for (const t of toks) {
    if (isSym(t, '(')) depth++;
    if (isSym(t, ')')) depth--;
    if (isSym(t, '/') && depth === 0) subs.push({ name: '', toks: [] });
    else subs[subs.length - 1].toks.push(t);
  }
  for (const s of subs.slice(1)) {
    const first = s.toks.shift();
    if (!first) continue;
    // 子指令名稱可能帶括號，例如 HISTOGRAM(NORMAL)、SCATTERPLOT(BIVAR)
    s.name = first.v.toUpperCase();
    s.orig = first.v;
    if (isSym(s.toks[0], '(')) {
      const close = s.toks.findIndex((t) => isSym(t, ')'));
      if (close > 0) {
        s.name += '(' + s.toks.slice(1, close).map((t) => t.v.toUpperCase()).join(' ') + ')';
        s.toks.splice(0, close + 1);
      }
    }
    if (isSym(s.toks[0], '=')) s.toks.shift();
  }
  if (isSym(subs[0].toks[0], '=')) subs[0].toks.shift();
  // 第一個子指令常常不寫斜線，例如「FREQUENCIES VARIABLES=性別」「T-TEST GROUPS=性別(1 2)」
  const head = subs[0].toks;
  if (head[0]?.k === 'word' && isSym(head[1], '=')) {
    subs.splice(1, 0, { name: head[0].v.toUpperCase(), toks: head.slice(2) });
    subs[0] = { name: '', toks: [] };
  }
  return subs.filter((s, i) => i === 0 || s.name);
}

class Ctx {
  private byUpper: Map<string, VarInfo>;
  constructor(public vars: VarInfo[]) {
    this.byUpper = new Map(vars.map((v) => [v.name.toUpperCase(), v]));
  }
  find(name: string): VarInfo | undefined {
    return this.byUpper.get(name.toUpperCase());
  }
  one(name: string): string {
    return (this.find(name) ?? fail(`找不到變數「${name}」`)).name;
  }
  info(name: string): VarInfo {
    return this.find(name)!;
  }
  /** 解析變數清單：支援 a b c、a, b、a TO c、ALL；遇到 stop 中的關鍵字就停止。回傳 [變數名稱, 用掉的 token 數] */
  list(toks: Tok[], stop: string[] = []): [string[], number] {
    const out: string[] = [];
    let i = 0;
    for (; i < toks.length; i++) {
      const t = toks[i];
      if (isSym(t, ',')) continue;
      if (t.k !== 'word') break;
      const u = t.v.toUpperCase();
      if (stop.includes(u) && !this.find(t.v)) break;
      if (u === 'ALL' && !this.find(t.v)) {
        out.push(...this.vars.map((v) => v.name));
        continue;
      }
      if (u === 'TO' && out.length && toks[i + 1]?.k === 'word' && !this.find('TO')) {
        const a = this.vars.findIndex((v) => v.name === out[out.length - 1]);
        const b = this.vars.findIndex((v) => v.name === this.one(toks[i + 1].v));
        if (b < a) fail(`「${out[out.length - 1]} TO ${toks[i + 1].v}」的順序與資料中的變數順序相反`);
        out.push(...this.vars.slice(a + 1, b + 1).map((v) => v.name));
        i++;
        continue;
      }
      out.push(this.one(t.v));
    }
    return [[...new Set(out)], i];
  }
  all(toks: Tok[], what = '變數'): string[] {
    const [vs, used] = this.list(toks);
    if (used < toks.length) fail(`無法解讀「${toks[used].v}」`);
    if (!vs.length) fail(`請指定${what}`);
    return vs;
  }
}

/** 取出關鍵字後括號內的數值，例如 CLUSTER(3)、PIN(.05) */
function paren(toks: Tok[], key: string): number | null {
  const i = toks.findIndex((t) => up(t) === key);
  if (i < 0 || !isSym(toks[i + 1], '(') || toks[i + 2]?.k !== 'num') return null;
  return Number(toks[i + 2].v);
}
const words = (toks: Tok[]) => toks.filter((t) => t.k === 'word').map((t) => t.v.toUpperCase());
const has = (toks: Tok[], ...keys: string[]) => words(toks).some((w) => keys.includes(w));

/** SPSS 運算式轉成本系統的算式：EQ／NE 等關鍵字、** 次方、函數名稱 */
export function translateExpr(src: string, ctx?: { find(name: string): VarInfo | undefined }): string {
  const parts = src.split(/('[^']*'|"[^"]*")/);
  return parts
    .map((p, i) => {
      if (i % 2) return p;
      let s = p.replace(/\*\*/g, '^').replace(/~=|¬=/g, '<>');
      const map: Record<string, string> = { EQ: '=', NE: '<>', LT: '<', LE: '<=', GT: '>', GE: '>=', RND: 'ROUND', SYSMIS: 'MISSING', LG10: 'LOG10', NMISS: 'NMISS', NVALID: 'NVALID' };
      s = s.replace(/[^\s()=<>+\-*/^,&|~!]+/g, (w) => {
        const v = ctx?.find(w);
        if (v) return v.name;
        return map[w.toUpperCase()] ?? w;
      });
      return s;
    })
    .join('');
}

function analysis(defId: string, slots: Record<string, SlotValue>, opts: AnalysisOptions['opts'] = {}): Action {
  return { t: 'analysis', defId, slots, opts };
}

/** 依測量尺度把自變數分成連續與類別 */
function splitPredictors(ctx: Ctx, names: string[]) {
  const covs = names.filter((n) => ctx.info(n).numeric && !ctx.info(n).nominal);
  return { covs, factors: names.filter((n) => !covs.includes(n)) };
}

type Handler = (subs: Sub[], ctx: Ctx, notes: string[], raw: string) => Action[];

/** [指令名稱（可多個字）, 處理函數]；比對時取最長相符 */
const COMMANDS: [string, Handler][] = [
  ['FREQUENCIES', (subs, ctx) => {
    const v = subs.find((s) => s.name === 'VARIABLES') ?? subs[0];
    return [analysis('frequencies', { vars: ctx.all(v.toks) }, { bar: subs.some((s) => s.name.startsWith('BARCHART')), mode: subs.some((s) => s.name === 'STATISTICS' && has(s.toks, 'MODE')) })];
  }],
  ['DESCRIPTIVES', (subs, ctx) => {
    const v = subs.find((s) => s.name === 'VARIABLES') ?? subs[0];
    const st = subs.find((s) => s.name === 'STATISTICS');
    const opts: AnalysisOptions['opts'] = {};
    if (st) {
      const all = has(st.toks, 'ALL');
      const on = (...k: string[]) => all || has(st.toks, ...k);
      Object.assign(opts, { mean: on('MEAN', 'DEFAULT'), sd: on('STDDEV', 'DEFAULT'), min: on('MIN', 'DEFAULT'), max: on('MAX', 'DEFAULT'), variance: on('VARIANCE'), range: on('RANGE'), sum: on('SUM'), se: on('SEMEAN'), skew: on('SKEWNESS'), kurt: on('KURTOSIS'), median: false });
    }
    return [analysis('descriptives', { vars: ctx.all(v.toks), splitBy: [] }, opts)];
  }],
  ['T-TEST', (subs, ctx, notes) => {
    const groups = subs.find((s) => s.name === 'GROUPS');
    const pairs = subs.find((s) => s.name === 'PAIRS');
    const testval = subs.find((s) => s.name === 'TESTVAL');
    const vs = subs.find((s) => s.name === 'VARIABLES');
    const crit = subs.find((s) => s.name === 'CRITERIA');
    const ci = crit ? paren(crit.toks, 'CI') : null;
    const ciOpt: AnalysisOptions['opts'] = ci !== null ? { ciWidth: ci <= 1 ? ci * 100 : ci } : {};
    if (pairs) {
      const [a, used] = ctx.list(pairs.toks, ['WITH']);
      if (up(pairs.toks[used]) !== 'WITH') return fail('PAIRS 需要寫成「PAIRS=變數 WITH 變數 (PAIRED)」');
      const [b] = ctx.list(pairs.toks.slice(used + 1));
      const paired = has(pairs.toks, 'PAIRED');
      const list: { i1: string; i2: string }[] = [];
      if (paired) a.forEach((x, i) => b[i] && list.push({ i1: x, i2: b[i] }));
      else for (const x of a) for (const y of b) list.push({ i1: x, i2: y });
      if (!list.length) fail('PAIRS 沒有可配對的變數');
      return [analysis('ttestPS', { pairs: list }, ciOpt)];
    }
    if (!vs) return fail('T-TEST 需要 /VARIABLES 子指令');
    if (groups) {
      const [g] = ctx.list(groups.toks);
      if (g.length !== 1) fail('GROUPS 需要一個分組變數');
      if (groups.toks.some((t) => t.k === 'num')) notes.push('GROUPS 括號內指定的組別代碼已忽略；分組變數若有兩組以上，請先用篩選留下要比較的兩組');
      return [analysis('ttestIS', { vars: ctx.all(vs.toks), group: g }, ciOpt)];
    }
    if (testval) return [analysis('ttestOneS', { vars: ctx.all(vs.toks) }, { testValue: Number(testval.toks[0]?.v ?? 0), ...ciOpt })];
    return fail('T-TEST 需要 GROUPS、PAIRS 或 TESTVAL 其中之一');
  }],
  ['ONEWAY', (subs, ctx, notes) => {
    const [deps, used] = ctx.list(subs[0].toks, ['BY']);
    if (up(subs[0].toks[used]) !== 'BY') return fail('ONEWAY 需要寫成「ONEWAY 依變數 BY 分組變數」');
    const [g] = ctx.list(subs[0].toks.slice(used + 1));
    if (!deps.length || g.length !== 1) fail('ONEWAY 需要至少一個依變數與一個分組變數');
    const opts: AnalysisOptions['opts'] = {};
    const ph = subs.find((s) => s.name === 'POSTHOC');
    if (ph) {
      const w = words(ph.toks);
      if (w.includes('TUKEY')) opts.phMethod = 'tukey';
      else if (w.includes('GH')) opts.phMethod = 'gamesHowell';
      opts.phExtra = [w.includes('LSD') && 'lsd', (w.includes('BONFERRONI') || w.includes('BTUKEY')) && 'bonferroni', w.includes('SIDAK') && 'sidak', w.includes('SCHEFFE') && 'scheffe', w.includes('SNK') && 'snk', w.includes('DUNCAN') && 'duncan', w.includes('DUNNETT') && 'dunnett'].filter((x): x is string => !!x);
      if (w.includes('TUKEY') && w.includes('GH')) notes.push('Tukey 與 Games-Howell 一次只能擇一，已採用 Tukey');
      // DUNNETT(1) 表示以第一組為控制組；未指定時為最後一組
      if (w.includes('DUNNETT')) opts.dunnettRef = paren(ph.toks, 'DUNNETT') === 1 ? 'first' : 'last';
      const other = w.filter((x) => !['TUKEY', 'GH', 'LSD', 'BONFERRONI', 'SIDAK', 'SCHEFFE', 'SNK', 'DUNCAN', 'DUNNETT', 'ALPHA'].includes(x));
      if (other.length) notes.push(`不支援的事後比較方法已忽略：${other.join('、')}`);
    }
    const st = subs.find((s) => s.name === 'STATISTICS');
    if (st) Object.assign(opts, { desc: has(st.toks, 'DESCRIPTIVES'), eqv: has(st.toks, 'HOMOGENEITY'), welchs: has(st.toks, 'WELCH') });
    if (subs.some((s) => s.name === 'PLOT')) opts.descPlot = true;
    return [analysis('anovaOneW', { deps, group: g }, opts)];
  }],
  ['UNIANOVA', (subs, ctx) => {
    const [dep, i1] = ctx.list(subs[0].toks, ['BY', 'WITH']);
    let rest = subs[0].toks.slice(i1);
    let factors: string[] = [], covs: string[] = [];
    if (up(rest[0]) === 'BY') {
      const [f, n] = ctx.list(rest.slice(1), ['WITH']);
      factors = f;
      rest = rest.slice(1 + n);
    }
    if (up(rest[0]) === 'WITH') covs = ctx.list(rest.slice(1))[0];
    if (dep.length !== 1 || !factors.length) fail('UNIANOVA 需要寫成「UNIANOVA 依變數 BY 因子 [WITH 共變數]」');
    const ph = subs.find((s) => s.name === 'POSTHOC');
    const opts: AnalysisOptions['opts'] = {};
    if (ph) {
      const w = words(ph.toks);
      opts.postHoc = true;
      opts.postHocCorr = [w.includes('TUKEY') && 'tukey', w.includes('SCHEFFE') && 'scheffe', w.includes('BONFERRONI') && 'bonf', w.includes('LSD') && 'none'].filter((x): x is string => !!x);
    }
    return [analysis('anova', { dep, factors, covs }, opts)];
  }],
  ['CORRELATIONS', (subs, ctx) => [analysis('corrMatrix', { vars: ctx.all((subs.find((s) => s.name === 'VARIABLES') ?? subs[0]).toks) })]],
  ['NONPAR CORR', (subs, ctx) => {
    const pr = subs.find((s) => s.name === 'PRINT');
    const both = !!pr && has(pr.toks, 'BOTH');
    const kendall = both || (!!pr && has(pr.toks, 'KENDALL'));
    return [analysis('corrMatrix', { vars: ctx.all((subs.find((s) => s.name === 'VARIABLES') ?? subs[0]).toks) }, { pearson: false, spearman: both || !kendall, kendall })];
  }],
  ['CROSSTABS', (subs, ctx, notes) => {
    const tb = subs.find((s) => s.name === 'TABLES') ?? subs[0];
    const [rows, i1] = ctx.list(tb.toks, ['BY']);
    if (up(tb.toks[i1]) !== 'BY') return fail('CROSSTABS 需要寫成「/TABLES=列變數 BY 欄變數」');
    const [cols, i2] = ctx.list(tb.toks.slice(i1 + 1), ['BY']);
    const after = tb.toks.slice(i1 + 1 + i2);
    const layers = up(after[0]) === 'BY' ? ctx.list(after.slice(1))[0] : [];
    const st = subs.find((s) => s.name === 'STATISTICS');
    const ce = subs.find((s) => s.name === 'CELLS');
    const opts: AnalysisOptions['opts'] = {};
    if (st) Object.assign(opts, { chiSq: has(st.toks, 'CHISQ', 'ALL'), phiCra: has(st.toks, 'PHI', 'ALL'), contCoef: has(st.toks, 'CC', 'ALL') });
    if (ce) Object.assign(opts, { obs: has(ce.toks, 'COUNT', 'ALL') || !has(ce.toks, 'ROW', 'COLUMN', 'TOTAL', 'EXPECTED'), exp: has(ce.toks, 'EXPECTED', 'ALL'), pcRow: has(ce.toks, 'ROW', 'ALL'), pcCol: has(ce.toks, 'COLUMN', 'ALL'), pcTot: has(ce.toks, 'TOTAL', 'ALL') });
    if (rows.length > 1 || cols.length > 1) notes.push('一次列出多個列或欄變數時，每一種組合各產生一張交叉表');
    const out: Action[] = [];
    if (st && has(st.toks, 'MCNEMAR')) {
      for (const r of rows) for (const c of cols) out.push(analysis('contTablesPaired', { rows: [r], cols: [c] }, { exact: true, pcRow: !!ce && has(ce.toks, 'ROW'), pcCol: !!ce && has(ce.toks, 'COLUMN') }));
      if (!has(st.toks, 'CHISQ', 'PHI', 'CC', 'ALL')) return out;
    }
    for (const r of rows) for (const c of cols) out.push(analysis('contTables', { rows: [r], cols: [c], layers }, opts));
    return out;
  }],
  ['REGRESSION', (subs, ctx, notes) => {
    const dep = subs.find((s) => s.name === 'DEPENDENT');
    const methods = subs.filter((s) => s.name === 'METHOD');
    if (!dep || !methods.length) return fail('REGRESSION 需要 /DEPENDENT 與 /METHOD 子指令');
    const y = ctx.all(dep.toks, '依變數');
    if (y.length !== 1) fail('DEPENDENT 只能有一個依變數');
    const st = subs.find((s) => s.name === 'STATISTICS');
    const crit = subs.find((s) => s.name === 'CRITERIA');
    const common = { collin: !!st && has(st.toks, 'COLLIN', 'TOL'), ci: !!st && has(st.toks, 'CI') };
    const kind = up(methods[0].toks[0]);
    const xs = (m: Sub) => ctx.all(m.toks.slice(1), '自變數');
    const STEP = ['STEPWISE', 'FORWARD', 'BACKWARD'];
    // 「ENTER 區塊 + 逐步區塊」：第一個區塊強迫進入，第二個區塊逐步選取
    const stepAt = STEP.includes(kind) ? 0 : kind === 'ENTER' && methods[1] && STEP.includes(up(methods[1].toks[0])) ? 1 : -1;
    if (stepAt >= 0) {
      if (methods.length > stepAt + 1) notes.push(`只採用前 ${stepAt + 1} 個 /METHOD 子指令`);
      const opts: AnalysisOptions['opts'] = { method: up(methods[stepAt].toks[0]).toLowerCase(), ...common };
      const pin = crit ? paren(crit.toks, 'PIN') : null, pout = crit ? paren(crit.toks, 'POUT') : null;
      if (pin !== null) opts.pin = pin;
      if (pout !== null) opts.pout = pout;
      const forced = stepAt === 1 ? xs(methods[0]) : [];
      const cand = splitPredictors(ctx, xs(methods[stepAt]).filter((v) => !forced.includes(v)));
      return [analysis('stepReg', { dep: y, forced, covs: cand.covs, factors: cand.factors }, opts)];
    }
    if (kind !== 'ENTER') return fail(`不支援的迴歸方法：${kind}（支援 ENTER、STEPWISE、FORWARD、BACKWARD）`);
    const b1 = splitPredictors(ctx, xs(methods[0]));
    const b2 = methods[1] && up(methods[1].toks[0]) === 'ENTER' ? splitPredictors(ctx, xs(methods[1])) : { covs: [], factors: [] };
    if (methods.length > 2) notes.push('階層迴歸最多支援兩個區塊，第三個以後的 /METHOD 已忽略');
    return [analysis('linReg', { dep: y, covs: b1.covs, factors: b1.factors, covs2: b2.covs, factors2: b2.factors }, { ...common, durbin: subs.some((s) => s.name === 'RESIDUALS' && has(s.toks, 'DURBIN')) })];
  }],
  ['LOGISTIC REGRESSION', (subs, ctx) => {
    const head = subs.find((s) => s.name === 'VARIABLES') ?? subs[0];
    const toks = up(head.toks[0]) === 'VARIABLES' ? head.toks.slice(1) : head.toks;
    const y = ctx.list(toks, ['WITH'])[0];
    const m = subs.find((s) => s.name === 'METHOD');
    if (y.length !== 1 || !m) return fail('LOGISTIC REGRESSION 需要寫成「LOGISTIC REGRESSION VARIABLES 依變數 /METHOD=ENTER 自變數」');
    const p = splitPredictors(ctx, ctx.all(m.toks.slice(1), '自變數'));
    return [analysis('logRegBin', { dep: y, covs: p.covs, factors: p.factors, covs2: [], factors2: [] })];
  }],
  ['RELIABILITY', (subs, ctx) => {
    const v = subs.find((s) => s.name === 'VARIABLES') ?? subs[0];
    return [analysis('reliability', { vars: ctx.all(v.toks), revItems: [] })];
  }],
  ['FACTOR', (subs, ctx, notes) => {
    const v = subs.find((s) => s.name === 'VARIABLES') ?? subs[0];
    const ex = subs.find((s) => s.name === 'EXTRACTION');
    const ro = subs.find((s) => s.name === 'ROTATION');
    const cr = subs.find((s) => s.name === 'CRITERIA');
    const opts: AnalysisOptions['opts'] = {};
    const rot = ro ? words(ro.toks)[0] : 'NOROTATE';
    opts.rotation = { VARIMAX: 'varimax', QUARTIMAX: 'quartimax', PROMAX: 'promax', OBLIMIN: 'oblimin', NOROTATE: 'none' }[rot] ?? 'varimax';
    const nf = cr ? paren(cr.toks, 'FACTORS') : null, me = cr ? paren(cr.toks, 'MINEIGEN') : null;
    if (nf !== null) Object.assign(opts, { nFactorMethod: 'fixed', nFactors: nf });
    else Object.assign(opts, { nFactorMethod: 'eigen', minEigen: me ?? 1 });
    if (subs.some((s) => s.name === 'PLOT' && has(s.toks, 'EIGEN'))) opts.screePlot = true;
    const method = ex ? words(ex.toks)[0] : 'PC';
    if (method === 'PC' || method === 'PA1') return [analysis('pca', { vars: ctx.all(v.toks) }, opts)];
    opts.extraction = method === 'ML' ? 'ml' : 'pa';
    if (!['PAF', 'PA2', 'ML'].includes(method)) notes.push(`萃取方法 ${method} 不支援，已改用主軸因素法`);
    return [analysis('efa', { vars: ctx.all(v.toks) }, opts)];
  }],
  ['QUICK CLUSTER', (subs, ctx) => {
    const cr = subs.find((s) => s.name === 'CRITERIA');
    const opts: AnalysisOptions['opts'] = { init: 'spss' };
    const k = cr ? paren(cr.toks, 'CLUSTER') ?? paren(cr.toks, 'CLUSTERS') : null, it = cr ? paren(cr.toks, 'MXITER') : null;
    if (k !== null) opts.k = k;
    if (it !== null) opts.maxit = it;
    const pr = subs.find((s) => s.name === 'PRINT');
    if (pr) Object.assign(opts, { initial: has(pr.toks, 'INITIAL'), anova: has(pr.toks, 'ANOVA'), dist: has(pr.toks, 'DISTAN') });
    return [analysis('clusterKM', { vars: ctx.all(subs[0].toks) }, opts)];
  }],
  ['CLUSTER', (subs, ctx, notes) => {
    const me = subs.find((s) => s.name === 'METHOD'), ms = subs.find((s) => s.name === 'MEASURE'), sv = subs.find((s) => s.name === 'SAVE');
    const opts: AnalysisOptions['opts'] = {};
    const m = me ? words(me.toks)[0] : 'BAVERAGE';
    opts.method = { BAVERAGE: 'average', WAVERAGE: 'within', WARD: 'ward', SINGLE: 'single', COMPLETE: 'complete', CENTROID: 'centroid', MEDIAN: 'median' }[m] ?? fail(`不支援的集群方法：${m}`);
    const d = ms ? words(ms.toks)[0] : 'SEUCLID';
    opts.measure = { SEUCLID: 'seuclid', EUCLID: 'euclid', BLOCK: 'block', CHEBYCHEV: 'chebychev', MINKOWSKI: 'minkowski', CORRELATION: 'pearson', COSINE: 'cosine' }[d] ?? fail(`不支援的距離量數：${d}`);
    if (d === 'MINKOWSKI' && ms) opts.power = paren(ms.toks, 'MINKOWSKI') ?? 3;
    const pr = subs.find((s) => s.name === 'PRINT');
    if (pr) Object.assign(opts, { schedule: has(pr.toks, 'SCHEDULE'), membership: has(pr.toks, 'CLUSTER') });
    if (pr && has(pr.toks, 'CLUSTER')) opts.k = paren(pr.toks, 'CLUSTER') ?? 3;
    const k = sv ? paren(sv.toks, 'CLUSTER') : null;
    if (k !== null) {
      opts.k = k;
      notes.push('集群成員不會自動存成變數，請在結果下方按「儲存為新變數」');
    }
    return [analysis('clusterH', { vars: ctx.all(subs[0].toks) }, opts)];
  }],
  ['DISCRIMINANT', (subs, ctx) => {
    const g = subs.find((s) => s.name === 'GROUPS'), v = subs.find((s) => s.name === 'VARIABLES');
    if (!g || !v) return fail('DISCRIMINANT 需要 /GROUPS 與 /VARIABLES 子指令');
    const pri = subs.find((s) => s.name === 'PRIORS');
    const me = subs.find((s) => s.name === 'METHOD'), st = subs.find((s) => s.name === 'STATISTICS');
    const opts: AnalysisOptions['opts'] = { prior: pri && has(pri.toks, 'SIZE') ? 'size' : 'equal' };
    if (me) {
      const w = words(me.toks)[0];
      if (w === 'WILKS') opts.method = 'stepwise';
      else if (w !== 'DIRECT') fail(`不支援的區別分析方法：${w}（支援 DIRECT 與 WILKS）`);
    }
    for (const key of ['FIN', 'FOUT'] as const) {
      const s2 = subs.find((s) => s.name === key);
      if (s2?.toks[0]?.k === 'num') opts[key.toLowerCase()] = Number(s2.toks[0].v);
    }
    if (st) {
      const all = has(st.toks, 'ALL');
      Object.assign(opts, { means: all || has(st.toks, 'MEAN', 'STDDEV'), univ: all || has(st.toks, 'UNIVF'), boxM: all || has(st.toks, 'BOXM'), fisher: all || has(st.toks, 'COEFF'), unstd: all || has(st.toks, 'RAW'), loo: all || has(st.toks, 'CROSSVALID'), classify: all || has(st.toks, 'TABLE', 'CROSSVALID') });
    }
    if (subs.some((s) => s.name === 'PLOT' && has(s.toks, 'COMBINED', 'SEPARATE', 'ALL'))) opts.plot = true;
    return [analysis('discrim', { group: ctx.list(g.toks)[0].slice(0, 1), vars: ctx.all(v.toks) }, opts)];
  }],
  ['NPAR TESTS', (subs, ctx) => {
    const out: Action[] = [];
    for (const s of subs.slice(1)) {
      if (s.name === 'CHISQUARE') for (const v of ctx.list(s.toks)[0]) out.push(analysis('propTestN', { var: [v] }));
      else if (s.name === 'K-W' || s.name === 'KRUSKAL-WALLIS') {
        const [deps, i] = ctx.list(s.toks, ['BY']);
        out.push(analysis('anovaNP', { deps, group: ctx.list(s.toks.slice(i + 1))[0].slice(0, 1) }));
      } else if (s.name === 'FRIEDMAN') out.push(analysis('anovaRMNP', { measures: ctx.list(s.toks)[0] }));
      else if (s.name === 'M-W' || s.name === 'MANN-WHITNEY') {
        const [vs, i] = ctx.list(s.toks, ['BY']);
        out.push(analysis('ttestIS', { vars: vs, group: ctx.list(s.toks.slice(i + 1))[0].slice(0, 1) }, { students: false, welchs: false, mann: true }));
      } else if (s.name === 'WILCOXON') {
        const [a, i] = ctx.list(s.toks, ['WITH']);
        const b = ctx.list(s.toks.slice(i + 1))[0];
        out.push(analysis('ttestPS', { pairs: a.map((x, j) => ({ i1: x, i2: b[j] ?? null })) }, { students: false, wilcoxon: true }));
      } else if (!['MISSING', 'STATISTICS', 'METHOD', 'EXPECTED'].includes(s.name)) fail(`NPAR TESTS 不支援 /${s.name}（支援 CHISQUARE、K-W、M-W、WILCOXON、FRIEDMAN）`);
    }
    return out.length ? out : fail('NPAR TESTS 需要指定檢定的子指令');
  }],
  ['KM', (subs, ctx) => {
    const [time, i] = ctx.list(subs[0].toks, ['BY']);
    const group = up(subs[0].toks[i]) === 'BY' ? ctx.list(subs[0].toks.slice(i + 1))[0].slice(0, 1) : [];
    const st = subs.find((s) => s.name === 'STATUS');
    if (time.length !== 1 || !st) return fail('KM 需要寫成「KM 時間 [BY 因子] /STATUS=狀態(1)」');
    const te = subs.find((s) => s.name === 'TEST');
    const tests = te ? [has(te.toks, 'LOGRANK') && 'logrank', has(te.toks, 'BRESLOW') && 'breslow', has(te.toks, 'TARONE') && 'tarone'].filter((x): x is string => !!x) : ['logrank'];
    const sr = subs.find((s) => s.name === 'STRATA'), cmp = subs.find((s) => s.name === 'COMPARE');
    return [analysis('survKM', { time, status: ctx.list(st.toks)[0].slice(0, 1), group, strata: sr ? ctx.list(sr.toks)[0].slice(0, 1) : [] }, { pairwise: !!cmp && has(cmp.toks, 'PAIRWISE'), event: st.toks.find((t) => t.k === 'num') ? Number(st.toks.find((t) => t.k === 'num')!.v) : 1, tests, table: subs.some((s) => s.name === 'PRINT' && has(s.toks, 'TABLE')) })];
  }],
  ['COXREG', (subs, ctx, notes) => {
    const time = ctx.list(subs[0].toks)[0];
    const st = subs.find((s) => s.name === 'STATUS'), m = subs.find((s) => s.name === 'METHOD');
    if (time.length !== 1 || !st || !m) return fail('COXREG 需要寫成「COXREG 時間 /STATUS=狀態(1) /METHOD=ENTER 共變數」');
    const kind = up(m.toks[0]);
    const method = kind === 'ENTER' ? 'enter' : kind === 'FSTEP' ? 'forward' : kind === 'BSTEP' ? 'backward' : fail(`不支援的 Cox 迴歸方法：${kind}（支援 ENTER、FSTEP、BSTEP）`);
    // 方法後面可能有 (LR)、(COND)、(WALD)：一律以概似比檢定決定移除
    let mt = m.toks.slice(1);
    if (isSym(mt[0], '(')) {
      const close = mt.findIndex((t) => isSym(t, ')'));
      if (up(mt[1]) !== 'LR') notes.push('逐步法的移除檢定一律採概似比 (LR)');
      mt = mt.slice(close + 1);
    }
    const names = ctx.all(mt, '共變數');
    // /CATEGORICAL 指定的變數當作類別共變數；未指定時依測量尺度判斷
    const cat = subs.find((s) => s.name === 'CATEGORICAL');
    const catVars = cat ? ctx.list(cat.toks)[0] : null;
    const p = catVars ? { covs: names.filter((n) => !catVars.includes(n)), factors: names.filter((n) => catVars.includes(n)) } : splitPredictors(ctx, names);
    const cons = subs.filter((s) => s.name.startsWith('CONTRAST'));
    const sr = subs.find((s) => s.name === 'STRATA'), crit = subs.find((s) => s.name === 'CRITERIA');
    const opts: AnalysisOptions['opts'] = { event: st.toks.find((t) => t.k === 'num') ? Number(st.toks.find((t) => t.k === 'num')!.v) : 1, method, ref: cons.some((c) => c.toks.some((t) => t.k === 'num' && Number(t.v) === 1)) ? 'first' : 'last' };
    const pin = crit ? paren(crit.toks, 'PIN') : null, pout = crit ? paren(crit.toks, 'POUT') : null;
    if (pin !== null) opts.pin = pin;
    if (pout !== null) opts.pout = pout;
    if (subs.some((s) => s.name === 'PLOT' && has(s.toks, 'SURVIVAL'))) opts.plot = true;
    return [analysis('survCox', { time, status: ctx.list(st.toks)[0].slice(0, 1), covs: p.covs, factors: p.factors, strata: sr ? ctx.list(sr.toks)[0].slice(0, 1) : [], tvars: [] }, opts)];
  }],
  ['MIXED', (subs, ctx, notes) => {
    const [dep, i1] = ctx.list(subs[0].toks, ['BY', 'WITH']);
    let rest = subs[0].toks.slice(i1);
    let factors: string[] = [], covs: string[] = [];
    if (up(rest[0]) === 'BY') {
      const [f, n] = ctx.list(rest.slice(1), ['WITH']);
      factors = f;
      rest = rest.slice(1 + n);
    }
    if (up(rest[0]) === 'WITH') covs = ctx.list(rest.slice(1))[0];
    const rnds = subs.filter((s) => s.name === 'RANDOM');
    const rpt = subs.find((s) => s.name === 'REPEATED');
    const subjectOf = (s: Sub) => {
      const i = s.toks.findIndex((t) => up(t) === 'SUBJECT');
      return i >= 0 ? ctx.one(s.toks[i + 2]?.v ?? '') : null;
    };
    const me = subs.find((s) => s.name === 'METHOD');
    const fx = subs.find((s) => s.name === 'FIXED');
    // /FIXED 裡有 a*b 的交互作用項：因子之間 → 「因子之間的所有交互作用」；牽涉共變數 → 「所有二因子交互作用」
    let inter = 'none';
    if (fx) {
      const stars = fx.toks.map((t) => t.v).join(' ').match(/[^\s|]+(\s*\*\s*[^\s|]+)+/g) ?? [];
      const parts = stars.flatMap((x) => x.split('*').map((y) => y.trim()));
      if (parts.length) inter = parts.every((n) => factors.some((f) => f.toUpperCase() === n.toUpperCase())) ? 'factors' : 'all2';
    }
    const base: AnalysisOptions['opts'] = { reml: !(me && has(me.toks, 'ML')), inter };
    if (dep.length !== 1) return fail('MIXED 需要一個依變數');
    if (rpt) {
      const subj = subjectOf(rpt);
      const time = ctx.list(rpt.toks, ['|', 'SUBJECT', 'COVTYPE'])[0];
      if (!subj || time.length !== 1) return fail('/REPEATED 需要寫成「/REPEATED=時間變數 | SUBJECT(受試者) COVTYPE(AR1)」');
      const ct = (() => {
        const i = rpt.toks.findIndex((t) => up(t) === 'COVTYPE');
        return i >= 0 ? up(rpt.toks[i + 2]) : 'DIAG';
      })();
      const covtype = { CS: 'cs', AR1: 'ar1', UN: 'un' }[ct] ?? fail(`不支援的共變數結構：${ct}（支援 CS、AR1、UN）`);
      if (rnds.length) notes.push('同時指定 /REPEATED 與 /RANDOM 時，只採用 /REPEATED 的共變數結構');
      return [analysis('mixed', { dep, cluster: [subj], covs, factors: factors.filter((f) => f !== subj), slopes: [], repeated: time }, { ...base, covtype })];
    }
    const rnd = rnds[0];
    const c1 = rnd ? subjectOf(rnd) : null;
    if (!rnd || !c1) return fail('MIXED 需要寫成「MIXED 依變數 [BY 因子] [WITH 共變數] /RANDOM=INTERCEPT | SUBJECT(集群變數)」或加上 /REPEATED');
    const cluster = [c1];
    const slopes = ctx.list(rnd.toks.filter((t) => up(t) !== 'INTERCEPT'), ['|', 'SUBJECT', 'COVTYPE'])[0].filter((v) => covs.includes(v));
    const c2 = rnds[1] ? subjectOf(rnds[1]) : null;
    if (rnds.length > 2) notes.push('最多支援兩個 /RANDOM 子指令');
    return [analysis('mixed', { dep, cluster, covs: covs.filter((v) => !slopes.includes(v)), factors: factors.filter((f) => f !== cluster[0] && f !== c2), slopes, cluster2: c2 && c2 !== c1 ? [c2] : [] }, base)];
  }],
  ['GRAPH', (subs, ctx) => {
    const out: Action[] = [];
    for (const s of subs.slice(1)) {
      const kind = s.name.replace(/\(.*$/, '');
      if (kind === 'HISTOGRAM') out.push(analysis('chartHist', { x: ctx.list(s.toks)[0].slice(0, 1), group: [] }, s.name.includes('NORMAL') ? { density: true, normal: true } : {}));
      else if (kind === 'SCATTERPLOT') {
        const [x, i] = ctx.list(s.toks, ['WITH']);
        const [y, j] = ctx.list(s.toks.slice(i + 1), ['BY']);
        const g = up(s.toks[i + 1 + j]) === 'BY' ? ctx.list(s.toks.slice(i + 2 + j))[0].slice(0, 1) : [];
        if (s.name.includes('MATRIX')) out.push(analysis('chartScatMat', { vars: x }));
        else if (x.length !== 1 || y.length !== 1) fail('SCATTERPLOT 需要寫成「/SCATTERPLOT(BIVAR)=X WITH Y」');
        else out.push(analysis('chartScatter', { x, y, group: g }));
      } else if (kind === 'BAR' || kind === 'LINE' || kind === 'PIE') {
        // COUNT BY x [BY g]、PCT BY x、MEAN(y) BY x [BY g]
        const fn = up(s.toks[0]);
        let i = 1;
        let y: string[] = [];
        if (isSym(s.toks[1], '(')) {
          y = [ctx.one(s.toks[2]?.v ?? '')];
          i = 4;
        }
        if (up(s.toks[i]) !== 'BY') fail(`/${kind} 需要寫成「COUNT BY 變數」或「MEAN(變數) BY 變數」`);
        const [x, n] = ctx.list(s.toks.slice(i + 1), ['BY']);
        const g = up(s.toks[i + 1 + n]) === 'BY' ? ctx.list(s.toks.slice(i + 2 + n))[0].slice(0, 1) : [];
        const stat = { MEAN: 'mean', MEDIAN: 'median', SUM: 'sum' }[fn] ?? 'mean';
        if (kind === 'PIE') out.push(analysis('chartPie', { x: x.slice(0, 1) }));
        else if (kind === 'LINE') out.push(analysis('chartLine', { x: x.slice(0, 1), y, group: g }, { stat, percent: fn === 'PCT' }));
        else out.push(analysis('chartBar', { x: x.slice(0, 1), y, group: g }, { stat, percent: fn === 'PCT', position: s.name.includes('STACK') ? 'stack' : 'dodge' }));
      } else if (kind === 'ERRORBAR') {
        const [y, i] = ctx.list(s.toks, ['BY']);
        out.push(analysis('chartMeans', { y: y.slice(0, 1), group: ctx.list(s.toks.slice(i + 1))[0].slice(0, 1) }, { error: s.name.includes('STERROR') ? 'se' : 'ci' }));
      } else if (!['TITLE', 'MISSING'].includes(kind)) fail(`GRAPH 不支援 /${kind}（支援 HISTOGRAM、SCATTERPLOT、BAR、LINE、PIE、ERRORBAR）`);
    }
    return out.length ? out : fail('GRAPH 需要指定圖表的子指令');
  }],
  ['EXAMINE', (subs, ctx, notes) => {
    const v = subs.find((s) => s.name === 'VARIABLES') ?? subs[0];
    const [vars, i] = ctx.list(v.toks, ['BY']);
    const by = up(v.toks[i]) === 'BY' ? ctx.list(v.toks.slice(i + 1))[0] : [];
    notes.push('EXAMINE 以描述性統計量（含常態性檢定、盒鬚圖、Q-Q 圖）代替');
    return [analysis('descriptives', { vars, splitBy: by }, { sw: true, box: true, qq: true, skew: true, kurt: true, se: true, iqr: true, range: true, variance: true })];
  }],
  // ---- 資料設定
  ['SORT CASES', (subs, ctx) => {
    const toks = up(subs[0].toks[0]) === 'BY' ? subs[0].toks.slice(1) : subs[0].toks;
    const keys: { name: string; desc: boolean }[] = [];
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.k !== 'word') continue;
      if (isSym(toks[i - 1], '(')) {
        if (keys.length) keys[keys.length - 1].desc = /^D/i.test(t.v);
        continue;
      }
      keys.push({ name: ctx.one(t.v), desc: false });
    }
    if (!keys.length) fail('SORT CASES 需要指定排序的變數');
    // (D) 寫在多個變數之後時，套用到它前面尚未指定方向的變數（SPSS 的規則）；這裡只處理緊鄰的那一個
    return [{ t: 'sort', keys }];
  }],
  ['SPLIT FILE', (subs, ctx) => {
    const toks = subs[0].toks;
    if (up(toks[0]) === 'OFF') return [{ t: 'split', vars: [], mode: 'separate' }];
    const mode = up(toks[0]) === 'SEPARATE' ? 'separate' : 'compare';
    const i = toks.findIndex((t) => up(t) === 'BY');
    if (i < 0) return fail('SPLIT FILE 需要寫成「SPLIT FILE [LAYERED | SEPARATE] BY 變數」或「SPLIT FILE OFF」');
    return [{ t: 'split', vars: ctx.all(toks.slice(i + 1), '分組變數'), mode }];
  }],
  ['WEIGHT', (subs, ctx) => {
    const toks = subs[0].toks;
    if (up(toks[0]) === 'OFF') return [{ t: 'weight', name: null }];
    if (up(toks[0]) !== 'BY' || !toks[1]) return fail('WEIGHT 需要寫成「WEIGHT BY 變數」或「WEIGHT OFF」');
    return [{ t: 'weight', name: ctx.one(toks[1].v) }];
  }],
  ['FILTER', (subs, ctx) => {
    const toks = subs[0].toks;
    if (up(toks[0]) === 'OFF') return [{ t: 'filter', expr: null }];
    if (up(toks[0]) !== 'BY' || !toks[1]) return fail('FILTER 需要寫成「FILTER BY 變數」或「FILTER OFF」');
    return [{ t: 'filter', expr: `${ctx.one(toks[1].v)} <> 0` }];
  }],
  ['USE ALL', () => [{ t: 'filter', expr: null }]],
  ['SELECT IF', (_s, ctx, notes, raw) => {
    notes.push('SELECT IF 以「篩選觀察值」實作：未選取的觀察值仍保留在資料中，只是不納入分析');
    return [{ t: 'filter', expr: translateExpr(raw, ctx), and: true }];
  }],
  ['COMPUTE', (_s, ctx, _n, raw) => {
    const m = raw.match(/^\s*([^\s=]+)\s*=\s*([\s\S]+)$/);
    if (!m) return fail('COMPUTE 需要寫成「COMPUTE 新變數 = 算式」');
    return [{ t: 'compute', name: ctx.find(m[1])?.name ?? m[1], expr: translateExpr(m[2], ctx) }];
  }],
  ['IF', (_s, ctx, _n, raw) => {
    // IF (條件) 目標 = 算式：只有條件成立的觀察值才指定新值
    let depth = 0, end = -1;
    const start = raw.indexOf('(');
    for (let i = start; i >= 0 && i < raw.length; i++) {
      if (raw[i] === '(') depth++;
      else if (raw[i] === ')' && --depth === 0) {
        end = i;
        break;
      }
    }
    const m = end > 0 ? raw.slice(end + 1).match(/^\s*([^\s=]+)\s*=\s*([\s\S]+)$/) : null;
    if (!m) return fail('IF 需要寫成「IF (條件) 目標變數 = 算式」');
    return [{ t: 'compute', name: ctx.find(m[1])?.name ?? m[1], expr: translateExpr(m[2], ctx), cond: translateExpr(raw.slice(start + 1, end), ctx) }];
  }],
  ['RECODE', (subs, ctx) => {
    const toks = subs[0].toks;
    const [sources, used] = ctx.list(toks);
    if (!sources.length) fail('RECODE 需要指定變數');
    const rules: RecodeRule[] = [];
    let i = used;
    const value = (t: Tok): number | string => (t.k === 'num' ? Number(t.v) : t.v);
    while (isSym(toks[i], '(')) {
      const close = toks.findIndex((t, j) => j > i && isSym(t, ')'));
      const inner = toks.slice(i + 1, close);
      const eq = inner.findIndex((t) => isSym(t, '='));
      if (close < 0 || eq < 0 || !inner[eq + 1]) fail('RECODE 的規則需要寫成 (舊值=新值)');
      const toTok = inner[eq + 1];
      const tu = up(toTok);
      const to: Pick<RecodeRule, 'to' | 'toKind'> = tu === 'COPY' ? { to: 'copy', toKind: 'copy' } : tu === 'SYSMIS' ? { to: null, toKind: 'missing' } : { to: value(toTok), toKind: 'value' };
      const from = inner.slice(0, eq).filter((t) => !isSym(t, ','));
      const w = from.map(up);
      const thru = w.indexOf('THRU');
      if (thru >= 0) {
        const lo = ['LO', 'LOWEST'].includes(w[thru - 1]) ? null : Number(from[thru - 1]?.v);
        const hi = ['HI', 'HIGHEST'].includes(w[thru + 1]) ? null : Number(from[thru + 1]?.v);
        if ((lo !== null && Number.isNaN(lo)) || (hi !== null && Number.isNaN(hi))) fail('THRU 的兩邊必須是數值、LO 或 HI');
        rules.push({ from: { kind: 'range', lo, hi }, ...to });
      } else if (w[0] === 'ELSE') rules.push({ from: { kind: 'else' }, ...to });
      else if (w[0] === 'MISSING' || w[0] === 'SYSMIS') rules.push({ from: { kind: 'missing' }, ...to });
      else for (const t of from) rules.push({ from: { kind: 'value', value: value(t) }, ...to });
      i = close + 1;
    }
    if (!rules.length) fail('RECODE 沒有任何規則');
    let into: string[] = [];
    if (up(toks[i]) === 'INTO') {
      into = toks.slice(i + 1).filter((t) => t.k === 'word').map((t) => t.v);
      if (into.length !== sources.length) fail('INTO 後面的新變數個數必須與來源變數相同');
    } else if (i < toks.length) fail(`無法解讀「${toks[i].v}」`);
    return [{ t: 'recode', sources, rules, into }];
  }],
  ['TEMPORARY', () => [{ t: 'temporary' }]],
  ['BREAK', () => [{ t: 'break' }]],
  ['AGGREGATE', (subs, ctx, notes) => {
    const out = subs.find((s) => s.name === 'OUTFILE');
    if (out && !out.toks.some((t) => t.v === '*')) notes.push('聚合結果一律放回目前的資料（OUTFILE=*）；要另存成檔案，請在聚合後用「檔案」選單匯出');
    const mode = out && has(out.toks, 'ADDVARIABLES') ? 'add' : 'replace';
    const br = subs.find((s) => s.name === 'BREAK');
    const by = br ? ctx.all(br.toks, '分組變數') : [];
    const FN: Record<string, string> = { MEAN: 'mean', SUM: 'sum', SD: 'sd', MEDIAN: 'median', MIN: 'min', MAX: 'max', N: 'n', NU: 'n', NMISS: 'nmiss', NUMISS: 'nmiss', FIRST: 'first', LAST: 'last' };
    const aggs: { src: string; fn: string; name: string }[] = [];
    let count: string | null = null;
    for (const s of subs.slice(1)) {
      if (['OUTFILE', 'BREAK', 'PRESORTED', 'MISSING', 'DOCUMENT'].includes(s.name)) continue;
      // 目標變數 [目標變數…] = 函數(來源變數 [來源變數…])
      const eq = s.toks.findIndex((t) => t.k === 'word' && FN[t.v.toUpperCase()] !== undefined && (isSym(s.toks[s.toks.indexOf(t) + 1], '(') || s.toks.indexOf(t) === s.toks.length - 1));
      const targets = [s.orig ?? s.name, ...s.toks.slice(0, Math.max(eq, 0)).filter((t) => t.k === 'word').map((t) => t.v)];
      const fnTok = s.toks[eq];
      if (eq < 0 || !fnTok) fail(`無法解讀聚合變數「${s.orig ?? s.name}」（寫法：新變數 = MEAN(變數)；支援 ${Object.keys(FN).join('、')}）`);
      const fn = FN[fnTok.v.toUpperCase()];
      if (!isSym(s.toks[eq + 1], '(')) {
        if (fn !== 'n') fail(`${fnTok.v} 需要指定來源變數`);
        count = targets[0];
        continue;
      }
      const close = s.toks.findIndex((t, j) => j > eq && isSym(t, ')'));
      const srcs = ctx.all(s.toks.slice(eq + 2, close), '來源變數');
      if (srcs.length !== targets.length) fail(`聚合變數「${targets.join(' ')}」的個數必須與來源變數相同`);
      srcs.forEach((src, i) => aggs.push({ src, fn, name: targets[i] }));
    }
    if (!aggs.length && !count) fail('AGGREGATE 需要至少一個聚合變數，例如「/平均 = MEAN(期末考)」');
    return [{ t: 'aggregate', by, aggs, count, mode }];
  }],
  ['VARSTOCASES', (subs, ctx) => {
    const makes = subs.filter((s) => s.name === 'MAKE');
    if (!makes.length) return fail('VARSTOCASES 需要 /MAKE 子指令，例如「/MAKE 分數 FROM 前測 後測 追蹤」');
    const stacks = makes.map((m) => {
      const i = m.toks.findIndex((t) => up(t) === 'FROM');
      if (i !== 1) fail('/MAKE 需要寫成「/MAKE 新變數 FROM 變數清單」');
      return { name: m.toks[0].v, vars: ctx.all(m.toks.slice(2), '要堆疊的變數') };
    });
    const ix = subs.find((s) => s.name === 'INDEX'), kp = subs.find((s) => s.name === 'KEEP'), nl = subs.find((s) => s.name === 'NULL');
    return [{ t: 'tolong', stacks, indexName: ix?.toks[0]?.v ?? 'Index1', keep: kp ? ctx.all(kp.toks) : null, dropMissing: !(nl && has(nl.toks, 'KEEP')) }];
  }],
  ['CASESTOVARS', (subs, ctx) => {
    const id = subs.find((s) => s.name === 'ID'), ix = subs.find((s) => s.name === 'INDEX'), dr = subs.find((s) => s.name === 'DROP');
    if (!id || !ix) return fail('CASESTOVARS 需要 /ID 與 /INDEX 子指令');
    return [{ t: 'towide', id: ctx.all(id.toks, '識別變數'), index: ctx.all(ix.toks, '索引變數')[0], drop: dr ? ctx.all(dr.toks) : [] }];
  }],
  ['FLIP', (subs, ctx) => {
    const v = subs.find((s) => s.name === 'VARIABLES') ?? subs[0], nn = subs.find((s) => s.name === 'NEWNAMES');
    return [{ t: 'transpose', vars: v.toks.length ? ctx.all(v.toks) : ctx.vars.filter((x) => x.numeric).map((x) => x.name), names: nn ? ctx.all(nn.toks)[0] : null }];
  }],
  ['TITLE', (subs) => [{ t: 'text', text: subs[0].toks.map((t) => t.v).join(' ') }]],
  ['SUBTITLE', (subs) => [{ t: 'text', text: subs[0].toks.map((t) => t.v).join(' ') }]],
  ['EXECUTE', () => [{ t: 'noop' }]],
  ['DATASET', () => [{ t: 'noop' }]],
  ['OUTPUT', () => [{ t: 'noop' }]],
  ['SET', () => [{ t: 'noop' }]],
  ['VARIABLE LABELS', () => fail('VARIABLE LABELS 請改在「變數檢視」設定')],
  ['VALUE LABELS', () => fail('VALUE LABELS 請改在「變數檢視」設定')],
  ['MISSING VALUES', () => fail('MISSING VALUES 請改在「變數檢視」設定')],
  ['GET', () => fail('GET 請改用「檔案 → 開啟資料或專案檔」')],
  ['SAVE', () => fail('SAVE 請改用「檔案」選單的儲存或匯出')],
];

const SORTED = [...COMMANDS].sort((a, b) => b[0].length - a[0].length);
/** 以原始文字處理（不先切成 token）的指令 */
const RAW = new Set(['COMPUTE', 'SELECT IF', 'IF']);

export const SUPPORTED_COMMANDS = [...COMMANDS.map((c) => c[0]), 'DO IF', 'LOOP', 'DO REPEAT', 'DEFINE'].filter((c) => !['BREAK', 'EXECUTE', 'DATASET', 'OUTPUT', 'SET', 'VARIABLE LABELS', 'VALUE LABELS', 'MISSING VALUES', 'GET', 'SAVE'].includes(c));

export { splitCommands };

const TRANSFORM = new Set<Action['t']>(['compute', 'doif', 'loop', 'break']);

function parseOne(line: number, text: string, ctx: Ctx): ParsedCommand {
  const flat = text.replace(/\s+/g, ' ');
  const head = flat.slice(0, 40);
  const notes: string[] = [];
  const upper = flat.toUpperCase();
  // SPSS 允許指令名稱縮寫成前幾個字母（至少 3 個）；這裡只接受完整名稱與常見縮寫
  const alias: Record<string, string> = { FREQ: 'FREQUENCIES', DESC: 'DESCRIPTIVES', CORR: 'CORRELATIONS', CROSSTAB: 'CROSSTABS', 'T-TEST': 'T-TEST', TTEST: 'T-TEST', REG: 'REGRESSION', EXEC: 'EXECUTE', 'SORT CASE': 'SORT CASES', NPAR: 'NPAR TESTS', 'NPTESTS': 'NPAR TESTS', 'NONPAR': 'NONPAR CORR', TEMP: 'TEMPORARY' };
  let name = SORTED.find(([n]) => upper === n || upper.startsWith(n + ' ') || upper.startsWith(n + '/') || upper.startsWith(n + '='))?.[0];
  let rest = name ? flat.slice(name.length) : '';
  if (!name) {
    const w = upper.match(/^[^\s/=(]+(?: CASE)?/)?.[0] ?? '';
    if (alias[w]) {
      name = alias[w];
      rest = flat.slice(w.length);
    }
  }
  if (!name) return { line, head, actions: [], notes, error: `不支援的指令「${upper.split(/[\s/=]/)[0]}」` };
  try {
    const handler = COMMANDS.find((c) => c[0] === name)![1];
    const raw = text.slice(text.toUpperCase().indexOf(name.split(' ').pop()!) + name.split(' ').pop()!.length);
    const actions = handler(RAW.has(name) ? [] : subcommands(tokenize(rest)), ctx, notes, raw.trim());
    return { line, head, actions, notes };
  } catch (e) {
    if (e instanceof SyntaxError2) return { line, head, actions: [], notes, error: e.message };
    throw e;
  }
}

/** 去掉條件式最外層的一對括號（整個式子被同一對括號包住時） */
function condOf(src: string, ctx: Ctx): string {
  const t = src.trim();
  if (!t) fail('缺少條件式');
  return translateExpr(t, ctx);
}

/** 解析一個單元：一般指令，或 DO IF … END IF、LOOP … END LOOP 整個結構。回傳解析結果與下一個指令的位置 */
function parseUnit(cmds: RawCommand[], i: number, ctx: Ctx): { pc: ParsedCommand; next: number } {
  const c = cmds[i];
  const flat = c.text.replace(/\s+/g, ' ').trim();
  const head = flat.slice(0, 40);
  if (c.error) return { pc: { line: c.line, head, actions: [], notes: [], error: c.error }, next: i + 1 };
  const isDoIf = /^DO IF\b/i.test(flat), isLoop = /^LOOP\b/i.test(flat);
  if (!isDoIf && !isLoop) {
    if (/^(END IF|ELSE IF|ELSE|END LOOP|END REPEAT)\b/i.test(flat)) return { pc: { line: c.line, head, actions: [], notes: [], error: `「${flat.split(' ').slice(0, 2).join(' ')}」前面沒有對應的 ${/LOOP/i.test(flat) ? 'LOOP' : /REPEAT/i.test(flat) ? 'DO REPEAT' : 'DO IF'}` }, next: i + 1 };
    return { pc: parseOne(c.line, c.text, ctx), next: i + 1 };
  }
  const notes: string[] = [];
  const closer = isDoIf ? /^END IF\b/i : /^END LOOP\b/i;
  // 先找出結構的結尾，發生錯誤時才能整個略過
  let depth = 0, end = -1;
  for (let j = i; j < cmds.length; j++) {
    const t = cmds[j].text.replace(/\s+/g, ' ').trim();
    if (/^(DO IF|LOOP)\b/i.test(t)) depth++;
    else if (/^(END IF|END LOOP)\b/i.test(t) && --depth === 0) {
      end = j;
      break;
    }
  }
  const bad = (msg: string, line = c.line) => ({ pc: { line, head, actions: [], notes, error: msg }, next: end < 0 ? cmds.length : end + 1 });
  if (end < 0 || !closer.test(cmds[end].text.replace(/\s+/g, ' ').trim())) return bad(isDoIf ? 'DO IF 缺少對應的 END IF' : 'LOOP 缺少對應的 END LOOP');
  try {
    const body = (from: number, to: number): Action[] => {
      const out: Action[] = [];
      for (let j = from; j < to; ) {
        const u = parseUnit(cmds, j, ctx);
        if (u.pc.error) throw new SyntaxError2(`第 ${u.pc.line} 行「${u.pc.head}」：${u.pc.error}`);
        for (const a of u.pc.actions) {
          if (!TRANSFORM.has(a.t)) throw new SyntaxError2(`第 ${u.pc.line} 行「${u.pc.head}」：DO IF 與 LOOP 裡只支援 COMPUTE、IF、DO IF、LOOP 與 BREAK`);
          out.push(a);
        }
        notes.push(...u.pc.notes);
        j = u.next;
      }
      return out;
    };
    if (isDoIf) {
      // 找出同一層的 ELSE IF／ELSE
      const marks: { at: number; cond: string | null }[] = [{ at: i, cond: condOf(flat.replace(/^DO IF\s*/i, ''), ctx) }];
      let d = 0;
      for (let j = i + 1; j < end; j++) {
        const t = cmds[j].text.replace(/\s+/g, ' ').trim();
        if (/^(DO IF|LOOP)\b/i.test(t)) d++;
        else if (/^(END IF|END LOOP)\b/i.test(t)) d--;
        else if (d === 0 && /^ELSE IF\b/i.test(t)) marks.push({ at: j, cond: condOf(t.replace(/^ELSE IF\s*/i, ''), ctx) });
        else if (d === 0 && /^ELSE$/i.test(t)) marks.push({ at: j, cond: null });
      }
      const branches = marks.map((m, k) => ({ cond: m.cond, body: body(m.at + 1, k + 1 < marks.length ? marks[k + 1].at : end) }));
      return { pc: { line: c.line, head, actions: [{ t: 'doif', branches }], notes }, next: end + 1 };
    }
    const spec = flat.replace(/^LOOP\s*/i, '');
    const action: Extract<Action, { t: 'loop' }> = { t: 'loop', body: [] };
    let rest = spec;
    const im = spec.match(/^([^\s=]+)\s*=\s*(-?[\d.]+)\s+TO\s+([\s\S]+?)(?:\s+BY\s+(-?[\d.]+))?(\s+IF\b[\s\S]*)?$/i);
    if (im) {
      const by = im[4] ? Number(im[4]) : 1;
      if (!by) fail('LOOP 的 BY 不可以是 0');
      action.index = { name: im[1], from: Number(im[2]), to: translateExpr(im[3], ctx), by };
      if (!im[1].startsWith('#')) notes.push(`迴圈變數「${im[1]}」只在迴圈內使用，不會存成資料中的變數`);
      rest = (im[5] ?? '').trim();
    }
    if (/^IF\b/i.test(rest)) action.whileCond = condOf(rest.replace(/^IF\s*/i, ''), ctx);
    else if (rest) fail('LOOP 需要寫成「LOOP #i = 1 TO 10 [BY 1] [IF (條件)]」');
    const tail = cmds[end].text.replace(/\s+/g, ' ').trim().replace(/^END LOOP\s*/i, '');
    if (/^IF\b/i.test(tail)) action.untilCond = condOf(tail.replace(/^IF\s*/i, ''), ctx);
    if (!action.index && !action.whileCond && !action.untilCond) notes.push('沒有指定次數或結束條件的迴圈最多執行 40 次（SPSS 的 MXLOOPS 預設值）');
    action.body = body(i + 1, end);
    return { pc: { line: c.line, head, actions: [action], notes }, next: end + 1 };
  } catch (e) {
    if (e instanceof SyntaxError2) return bad(e.message);
    throw e;
  }
}

export function parseSyntax(src: string, vars: VarInfo[]): ParsedCommand[] {
  const ctx = new Ctx(vars);
  const cmds = expandSyntax(src, vars.map((v) => v.name));
  const out: ParsedCommand[] = [];
  for (let i = 0; i < cmds.length; ) {
    const u = parseUnit(cmds, i, ctx);
    out.push(u.pc);
    i = u.next;
  }
  return out;
}
