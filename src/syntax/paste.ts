// 「貼上語法」：把對話框的設定轉成 SPSS 語法（與 spss.ts 能解讀的子集相同，貼上後可以直接執行）。
import { vars } from '../analyses/defs';
import type { AnalysisDef, AnalysisOptions } from '../analyses/types';
import type { CellValue } from '../engine/types';
import { tx } from '../i18n';

export interface PasteContext {
  /** 變數的有效值（用來寫出 GROUPS=性別(1 2) 這類需要組別代碼的語法）；找不到變數時回傳空陣列 */
  values(name: string): CellValue[];
}

type Opts = AnalysisOptions['opts'];
const on = (o: Opts, k: string, def = false) => (o[k] === undefined ? def : o[k] === true);
const num = (o: Opts, k: string, def: number) => (typeof o[k] === 'number' ? (o[k] as number) : def);
const str = (o: Opts, k: string, def: string) => (typeof o[k] === 'string' ? (o[k] as string) : def);
const list = (o: Opts, k: string) => (Array.isArray(o[k]) ? (o[k] as string[]) : []);
/** .05 這種 SPSS 慣用的寫法 */
const p = (x: number) => String(x).replace(/^0\./, '.');

function distinct(ctx: PasteContext, name: string): (number | string)[] {
  const seen = new Set<number | string>();
  for (const v of ctx.values(name)) if (v !== null && v !== '') seen.add(v);
  return [...seen].sort((a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))));
}
const lit = (v: number | string) => (typeof v === 'number' ? String(v) : `'${v}'`);
/** 分組變數後面的 (最小值 最大值)；不是數值時省略 */
function range(ctx: PasteContext, name: string): string {
  const d = distinct(ctx, name).filter((x): x is number => typeof x === 'number');
  return d.length ? `(${d[0]} ${d[d.length - 1]})` : '';
}

const join = (lines: (string | false | null | undefined)[]) => lines.filter((x): x is string => !!x).join('\n  ') + '.';

type Gen = (o: AnalysisOptions, ctx: PasteContext, notes: string[]) => string | null;

const GENERATORS: Record<string, Gen> = {
  frequencies: (o) => join([`FREQUENCIES VARIABLES=${vars(o, 'vars').join(' ')}`, on(o.opts, 'mode') && '/STATISTICS=MODE', on(o.opts, 'bar') && '/BARCHART FREQ']),
  descriptives: (o) => {
    const vs = vars(o, 'vars'), by = vars(o, 'splitBy');
    if (by.length || on(o.opts, 'sw') || on(o.opts, 'box') || on(o.opts, 'qq')) return join([`EXAMINE VARIABLES=${vs.join(' ')}${by.length ? ` BY ${by.join(' ')}` : ''}`, '/PLOT BOXPLOT NPPLOT', '/STATISTICS DESCRIPTIVES']);
    const st = [on(o.opts, 'mean', true) && 'MEAN', on(o.opts, 'sd', true) && 'STDDEV', on(o.opts, 'min', true) && 'MIN', on(o.opts, 'max', true) && 'MAX', on(o.opts, 'variance') && 'VARIANCE', on(o.opts, 'range') && 'RANGE', on(o.opts, 'sum') && 'SUM', on(o.opts, 'se') && 'SEMEAN', on(o.opts, 'skew') && 'SKEWNESS', on(o.opts, 'kurt') && 'KURTOSIS'].filter(Boolean);
    return join([`DESCRIPTIVES VARIABLES=${vs.join(' ')}`, st.length ? `/STATISTICS=${st.join(' ')}` : null]);
  },
  ttestOneS: (o) => join([`T-TEST /TESTVAL=${num(o.opts, 'testValue', 0)}`, `/VARIABLES=${vars(o, 'vars').join(' ')}`, `/CRITERIA=CI(${p(num(o.opts, 'ciWidth', 95) / 100)})`]),
  ttestIS: (o, ctx, notes) => {
    const g = vars(o, 'group')[0], vs = vars(o, 'vars').join(' ');
    const d = distinct(ctx, g).slice(0, 2);
    const codes = d.length === 2 ? `(${d.map(lit).join(' ')})` : '(1 2)';
    if (d.length !== 2) notes.push(tx('Change the numbers in the GROUPS parentheses to the codes of the two groups to compare'));
    const out: string[] = [];
    if (on(o.opts, 'students', true) || on(o.opts, 'welchs')) out.push(join([`T-TEST GROUPS=${g}${codes}`, `/VARIABLES=${vs}`, `/CRITERIA=CI(${p(num(o.opts, 'ciWidth', 95) / 100)})`]));
    if (on(o.opts, 'mann')) out.push(join([`NPAR TESTS /M-W=${vs} BY ${g}${codes}`]));
    return out.join('\n') || null;
  },
  ttestPS: (o) => {
    const pairs = ((o.slots.pairs ?? []) as { i1: string | null; i2: string | null }[]).filter((x) => x.i1 && x.i2);
    if (!pairs.length) return null;
    const a = pairs.map((x) => x.i1).join(' '), b = pairs.map((x) => x.i2).join(' ');
    const out: string[] = [];
    if (on(o.opts, 'students', true)) out.push(join([`T-TEST PAIRS=${a} WITH ${b} (PAIRED)`, `/CRITERIA=CI(${p(num(o.opts, 'ciWidth', 95) / 100)})`]));
    if (on(o.opts, 'wilcoxon')) out.push(join([`NPAR TESTS /WILCOXON=${a} WITH ${b} (PAIRED)`]));
    return out.join('\n') || null;
  },
  anovaOneW: (o) => {
    const ph = [str(o.opts, 'phMethod', 'none') === 'tukey' && 'TUKEY', str(o.opts, 'phMethod', 'none') === 'gamesHowell' && 'GH', ...list(o.opts, 'phExtra').map((m) => (m === 'dunnett' ? (str(o.opts, 'dunnettRef', 'last') === 'first' ? 'DUNNETT(1)' : 'DUNNETT') : m.toUpperCase()))].filter(Boolean);
    const st = [on(o.opts, 'desc', true) && 'DESCRIPTIVES', on(o.opts, 'eqv', true) && 'HOMOGENEITY', on(o.opts, 'welchs', true) && 'WELCH'].filter(Boolean);
    return join([`ONEWAY ${vars(o, 'deps').join(' ')} BY ${vars(o, 'group')[0]}`, st.length ? `/STATISTICS ${st.join(' ')}` : null, on(o.opts, 'descPlot') && '/PLOT MEANS', ph.length ? `/POSTHOC=${ph.join(' ')} ALPHA(0.05)` : null]);
  },
  anova: (o) => {
    const f = vars(o, 'factors'), c = vars(o, 'covs');
    const corr = list(o.opts, 'postHocCorr').map((m) => ({ tukey: 'TUKEY', scheffe: 'SCHEFFE', bonf: 'BONFERRONI', none: 'LSD' })[m]).filter(Boolean);
    return join([`UNIANOVA ${vars(o, 'dep')[0]} BY ${f.join(' ')}${c.length ? ` WITH ${c.join(' ')}` : ''}`, '/METHOD=SSTYPE(3)', on(o.opts, 'postHoc') && corr.length ? `/POSTHOC=${f.join(' ')}(${corr.join(' ')})` : null, '/PRINT=ETASQ DESCRIPTIVE HOMOGENEITY']);
  },
  corrMatrix: (o) => {
    const vs = vars(o, 'vars').join(' ');
    const out: string[] = [];
    if (on(o.opts, 'pearson', true)) out.push(join([`CORRELATIONS /VARIABLES=${vs}`, '/PRINT=TWOTAIL NOSIG']));
    const sp = on(o.opts, 'spearman'), kd = on(o.opts, 'kendall');
    if (sp || kd) out.push(join([`NONPAR CORR /VARIABLES=${vs}`, `/PRINT=${sp && kd ? 'BOTH' : sp ? 'SPEARMAN' : 'KENDALL'} TWOTAIL NOSIG`]));
    return out.join('\n') || null;
  },
  contTables: (o) => {
    const layers = vars(o, 'layers');
    const st = [on(o.opts, 'chiSq', true) && 'CHISQ', on(o.opts, 'phiCra') && 'PHI', on(o.opts, 'contCoef') && 'CC'].filter(Boolean);
    const ce = [on(o.opts, 'obs', true) && 'COUNT', on(o.opts, 'exp') && 'EXPECTED', on(o.opts, 'pcRow') && 'ROW', on(o.opts, 'pcCol') && 'COLUMN', on(o.opts, 'pcTot') && 'TOTAL'].filter(Boolean);
    return join([`CROSSTABS /TABLES=${vars(o, 'rows')[0]} BY ${vars(o, 'cols')[0]}${layers.length ? ` BY ${layers.join(' ')}` : ''}`, st.length ? `/STATISTICS=${st.join(' ')}` : null, ce.length ? `/CELLS=${ce.join(' ')}` : null]);
  },
  contTablesPaired: (o) => join([`CROSSTABS /TABLES=${vars(o, 'rows')[0]} BY ${vars(o, 'cols')[0]}`, '/STATISTICS=MCNEMAR', [on(o.opts, 'pcRow') && 'ROW', on(o.opts, 'pcCol') && 'COLUMN'].some(Boolean) ? `/CELLS=COUNT${on(o.opts, 'pcRow') ? ' ROW' : ''}${on(o.opts, 'pcCol') ? ' COLUMN' : ''}` : null]),
  linReg: (o, _ctx, notes) => {
    const b1 = [...vars(o, 'covs'), ...vars(o, 'factors')], b2 = [...vars(o, 'covs2'), ...vars(o, 'factors2')];
    if (vars(o, 'factors').length + vars(o, 'factors2').length) notes.push(tx('REGRESSION in SPSS does not accept categorical predictors: before running in SPSS, recode categorical variables into 0/1 dummy variables'));
    const st = ['COEFF', 'OUTS', 'R', 'ANOVA', on(o.opts, 'collin') && 'COLLIN TOL', on(o.opts, 'ci') && `CI(${num(o.opts, 'ciWidth', 95)})`].filter(Boolean);
    return join(['REGRESSION', `/STATISTICS ${st.join(' ')}`, `/DEPENDENT ${vars(o, 'dep')[0]}`, `/METHOD=ENTER ${b1.join(' ')}`, b2.length ? `/METHOD=ENTER ${b2.join(' ')}` : null, on(o.opts, 'durbin') && '/RESIDUALS DURBIN']);
  },
  stepReg: (o, _ctx, notes) => {
    const forced = vars(o, 'forced'), cand = [...vars(o, 'covs').filter((v) => !forced.includes(v)), ...vars(o, 'factors')];
    if (vars(o, 'factors').length) notes.push(tx('REGRESSION in SPSS does not accept categorical predictors: before running in SPSS, recode categorical variables into 0/1 dummy variables'));
    const st = ['COEFF', 'OUTS', 'R', 'ANOVA', 'CHANGE', on(o.opts, 'collin') && 'COLLIN TOL', on(o.opts, 'ci') && `CI(${num(o.opts, 'ciWidth', 95)})`].filter(Boolean);
    return join(['REGRESSION', `/STATISTICS ${st.join(' ')}`, `/CRITERIA=PIN(${p(num(o.opts, 'pin', 0.05))}) POUT(${p(num(o.opts, 'pout', 0.1))})`, `/DEPENDENT ${vars(o, 'dep')[0]}`, forced.length ? `/METHOD=ENTER ${forced.join(' ')}` : null, `/METHOD=${str(o.opts, 'method', 'stepwise').toUpperCase()} ${cand.join(' ')}`]);
  },
  logRegBin: (o, _ctx, notes) => {
    const f = [...vars(o, 'factors'), ...vars(o, 'factors2')];
    const b1 = [...vars(o, 'covs'), ...vars(o, 'factors')], b2 = [...vars(o, 'covs2'), ...vars(o, 'factors2')];
    if (b2.length) notes.push(tx('When this app reads the syntax back, only the first /METHOD block is used'));
    return join([`LOGISTIC REGRESSION VARIABLES ${vars(o, 'dep')[0]}`, `/METHOD=ENTER ${b1.join(' ')}`, b2.length ? `/METHOD=ENTER ${b2.join(' ')}` : null, f.length ? `/CATEGORICAL=${f.join(' ')}` : null, '/PRINT=CI(95)']);
  },
  reliability: (o) => join([`RELIABILITY /VARIABLES=${vars(o, 'vars').join(' ')}`, "/SCALE('ALL VARIABLES') ALL", '/MODEL=ALPHA', '/SUMMARY=TOTAL']),
  pca: (o, _ctx, notes) => factor(o, notes, 'PC'),
  efa: (o, _ctx, notes) => factor(o, notes, str(o.opts, 'extraction', 'pa') === 'ml' ? 'ML' : 'PAF'),
  clusterKM: (o, _ctx, notes) => {
    if (on(o.opts, 'standardize')) notes.push(tx('QUICK CLUSTER in SPSS does not standardize automatically: save z scores with DESCRIPTIVES /SAVE first, then cluster'));
    const pr = [on(o.opts, 'initial') && 'INITIAL', on(o.opts, 'anova', true) && 'ANOVA', on(o.opts, 'dist') && 'DISTAN'].filter(Boolean);
    return join([`QUICK CLUSTER ${vars(o, 'vars').join(' ')}`, '/MISSING=LISTWISE', `/CRITERIA=CLUSTER(${num(o.opts, 'k', 3)}) MXITER(${num(o.opts, 'maxit', 10)}) CONVERGE(0)`, '/METHOD=KMEANS(NOUPDATE)', pr.length ? `/PRINT ${pr.join(' ')}` : null]);
  },
  clusterH: (o, _ctx, notes) => {
    if (on(o.opts, 'standardize')) notes.push(tx('To standardize in SPSS, choose z scores in PROXIMITIES or in the “Method” dialog'));
    const method = { average: 'BAVERAGE', within: 'WAVERAGE', ward: 'WARD', single: 'SINGLE', complete: 'COMPLETE', centroid: 'CENTROID', median: 'MEDIAN' }[str(o.opts, 'method', 'average')] ?? 'BAVERAGE';
    const ms = str(o.opts, 'measure', 'seuclid');
    const measure = ms === 'minkowski' ? `MINKOWSKI(${num(o.opts, 'power', 3)})` : ({ seuclid: 'SEUCLID', euclid: 'EUCLID', block: 'BLOCK', chebychev: 'CHEBYCHEV', pearson: 'CORRELATION', cosine: 'COSINE' }[ms] ?? 'SEUCLID');
    const k = num(o.opts, 'k', 3);
    const pr = [on(o.opts, 'schedule', true) && 'SCHEDULE', on(o.opts, 'membership') && `CLUSTER(${k})`].filter(Boolean);
    return join([`CLUSTER ${vars(o, 'vars').join(' ')}`, `/METHOD ${method}`, `/MEASURE=${measure}`, pr.length ? `/PRINT ${pr.join(' ')}` : null, on(o.opts, 'dendPlot', true) && '/PLOT DENDROGRAM', `/SAVE CLUSTER(${k})`]);
  },
  discrim: (o, ctx) => {
    const g = vars(o, 'group')[0];
    const st = [on(o.opts, 'means', true) && 'MEAN STDDEV', on(o.opts, 'univ', true) && 'UNIVF', on(o.opts, 'boxM') && 'BOXM', on(o.opts, 'fisher') && 'COEFF', on(o.opts, 'unstd') && 'RAW', on(o.opts, 'classify', true) && 'TABLE', on(o.opts, 'loo') && 'CROSSVALID'].filter(Boolean);
    const step = str(o.opts, 'method', 'enter') === 'stepwise';
    return join([`DISCRIMINANT /GROUPS=${g}${range(ctx, g)}`, `/VARIABLES=${vars(o, 'vars').join(' ')}`, '/ANALYSIS ALL', step && '/METHOD=WILKS', step && `/FIN=${num(o.opts, 'fin', 3.84)}`, step && `/FOUT=${num(o.opts, 'fout', 2.71)}`, `/PRIORS ${str(o.opts, 'prior', 'equal') === 'size' ? 'SIZE' : 'EQUAL'}`, st.length ? `/STATISTICS=${st.join(' ')}` : null, on(o.opts, 'plot') && '/PLOT=COMBINED', '/CLASSIFY=NONMISSING POOLED']);
  },
  propTestN: (o) => join([`NPAR TESTS /CHISQUARE=${vars(o, 'var').join(' ')}`, '/EXPECTED=EQUAL']),
  anovaNP: (o, ctx) => join([`NPAR TESTS /K-W=${vars(o, 'deps').join(' ')} BY ${vars(o, 'group')[0]}${range(ctx, vars(o, 'group')[0])}`]),
  anovaRMNP: (o) => join([`NPAR TESTS /FRIEDMAN=${vars(o, 'measures').join(' ')}`]),
  survKM: (o) => {
    const g = vars(o, 'group')[0], s = vars(o, 'strata')[0];
    const tests = list(o.opts, 'tests').map((t) => ({ logrank: 'LOGRANK', breslow: 'BRESLOW', tarone: 'TARONE' })[t]).filter(Boolean);
    return join([`KM ${vars(o, 'time')[0]}${g ? ` BY ${g}` : ''}`, `/STATUS=${vars(o, 'status')[0]}(${num(o.opts, 'event', 1)})`, g && s ? `/STRATA=${s}` : null, `/PRINT ${on(o.opts, 'table') ? 'TABLE ' : ''}MEAN`, on(o.opts, 'plot', true) && '/PLOT SURVIVAL', g && tests.length ? `/TEST ${tests.join(' ')}` : null, g && tests.length ? `/COMPARE OVERALL ${on(o.opts, 'pairwise') ? 'PAIRWISE' : 'POOLED'}` : null]);
  },
  survCox: (o, _ctx, notes) => {
    const f = vars(o, 'factors'), s = vars(o, 'strata')[0], tv = vars(o, 'tvars');
    const xs = [...new Set([...vars(o, 'covs'), ...tv]), ...f];
    if (tv.length) notes.push(tx('A time-dependent covariate requires a separate TIME PROGRAM in SPSS (COMPUTE T_COV_ = T_ * {0}.), which is not generated here', tv[0]));
    const method = { enter: 'ENTER', forward: 'FSTEP(LR)', backward: 'BSTEP(LR)' }[str(o.opts, 'method', 'enter')] ?? 'ENTER';
    const first = str(o.opts, 'ref', 'last') === 'first';
    return join([`COXREG ${vars(o, 'time')[0]}`, `/STATUS=${vars(o, 'status')[0]}(${num(o.opts, 'event', 1)})`, s ? `/STRATA=${s}` : null, f.length ? `/CATEGORICAL=${f.join(' ')}` : null, ...f.map((v) => `/CONTRAST (${v})=Indicator${first ? '(1)' : ''}`), `/METHOD=${method} ${xs.join(' ')}`, on(o.opts, 'plot') && '/PLOT SURVIVAL', `/PRINT=CI(${num(o.opts, 'ciWidth', 95)})`, `/CRITERIA=PIN(${p(num(o.opts, 'pin', 0.05))}) POUT(${p(num(o.opts, 'pout', 0.1))}) ITERATE(20)`]);
  },
  mixed: (o) => {
    const slopes = vars(o, 'slopes');
    const covs = [...new Set([...vars(o, 'covs'), ...slopes])], f = vars(o, 'factors');
    const inter = str(o.opts, 'inter', 'none');
    const terms = [...covs, ...f];
    const pairs = (xs: string[]) => xs.flatMap((a, i) => xs.slice(i + 1).map((b) => `${a}*${b}`));
    if (inter === 'factors' && f.length > 1) {
      // 完全因子設計：所有階次的交互作用
      const n = f.length;
      for (let mask = 1; mask < 1 << n; mask++) {
        const sub = f.filter((_, i) => mask & (1 << i));
        if (sub.length > 1) terms.push(sub.join('*'));
      }
    } else if (inter === 'all2') terms.push(...pairs([...covs, ...f]));
    const cl = vars(o, 'cluster')[0], c2 = vars(o, 'cluster2')[0], rep = vars(o, 'repeated')[0];
    const ct = str(o.opts, 'covtype', 'none');
    const head = `MIXED ${vars(o, 'dep')[0]}${f.length ? ` BY ${f.join(' ')}` : ''}${covs.length ? ` WITH ${covs.join(' ')}` : ''}`;
    const common = [head, `/FIXED=${terms.join(' ')} | SSTYPE(3)`, `/METHOD=${o.opts.reml === false ? 'ML' : 'REML'}`, '/PRINT=SOLUTION TESTCOV'];
    if (rep && ct !== 'none') return join([...common, `/REPEATED=${rep} | SUBJECT(${cl}) COVTYPE(${ct.toUpperCase()})`]);
    return join([...common, `/RANDOM=INTERCEPT${slopes.length ? ' ' + slopes.join(' ') : ''} | SUBJECT(${cl}) COVTYPE(${slopes.length ? 'UN' : 'VC'})`, c2 ? `/RANDOM=INTERCEPT | SUBJECT(${c2}) COVTYPE(VC)` : null]);
  },
  chartHist: (o) => join([`GRAPH /HISTOGRAM${on(o.opts, 'normal') ? '(NORMAL)' : ''}=${vars(o, 'x')[0]}`]),
  chartBar: (o) => {
    const x = vars(o, 'x')[0], y = vars(o, 'y')[0], g = vars(o, 'group')[0];
    const fn = y ? `${str(o.opts, 'stat', 'mean').toUpperCase()}(${y})` : on(o.opts, 'percent') ? 'PCT' : 'COUNT';
    const kind = !g ? 'SIMPLE' : str(o.opts, 'position', 'dodge') === 'dodge' ? 'GROUPED' : 'STACK';
    return join([`GRAPH /BAR(${kind})=${fn} BY ${x}${g ? ` BY ${g}` : ''}`]);
  },
  chartLine: (o) => {
    const x = vars(o, 'x')[0], y = vars(o, 'y')[0], g = vars(o, 'group')[0];
    const fn = y ? `${str(o.opts, 'stat', 'mean').toUpperCase()}(${y})` : on(o.opts, 'percent') ? 'PCT' : 'COUNT';
    return join([`GRAPH /LINE(${g ? 'MULTIPLE' : 'SIMPLE'})=${fn} BY ${x}${g ? ` BY ${g}` : ''}`]);
  },
  chartPie: (o) => join([`GRAPH /PIE=COUNT BY ${vars(o, 'x')[0]}`]),
  chartScatter: (o) => join([`GRAPH /SCATTERPLOT(BIVAR)=${vars(o, 'x')[0]} WITH ${vars(o, 'y')[0]}${vars(o, 'group')[0] ? ` BY ${vars(o, 'group')[0]}` : ''}`]),
  chartScatter3D: (o) => join([`GRAPH /SCATTERPLOT(XYZ)=${vars(o, 'x')[0]} WITH ${vars(o, 'y')[0]} WITH ${vars(o, 'z')[0]}${vars(o, 'group')[0] ? ` BY ${vars(o, 'group')[0]}` : ''}`]),
  chartScatMat: (o) => join([`GRAPH /SCATTERPLOT(MATRIX)=${vars(o, 'vars').join(' ')}`]),
  chartMeans: (o) => join([`GRAPH /ERRORBAR(${str(o.opts, 'error', 'ci') === 'se' ? 'STERROR 1' : 'CI 95'})=${vars(o, 'y')[0]} BY ${vars(o, 'group')[0]}`]),
};

function factor(o: AnalysisOptions, notes: string[], extraction: string): string {
  const m = str(o.opts, 'nFactorMethod', 'parallel');
  if (m === 'parallel') notes.push(tx('SPSS has no built-in parallel analysis; the “eigenvalues greater than 1” criterion is used here instead'));
  const crit = m === 'fixed' ? `FACTORS(${num(o.opts, 'nFactors', 1)})` : `MINEIGEN(${num(o.opts, 'minEigen', 1)})`;
  const rot = { none: 'NOROTATE', varimax: 'VARIMAX', quartimax: 'QUARTIMAX', promax: 'PROMAX(4)', oblimin: 'OBLIMIN(0)' }[str(o.opts, 'rotation', 'varimax')];
  if (!rot) notes.push(tx('SPSS does not have this rotation method; VARIMAX is used here instead'));
  return join([`FACTOR /VARIABLES ${vars(o, 'vars').join(' ')}`, '/MISSING LISTWISE', '/PRINT INITIAL KMO EXTRACTION ROTATION', on(o.opts, 'screePlot') && '/PLOT EIGEN', `/CRITERIA ${crit} ITERATE(25)`, `/EXTRACTION ${extraction}`, `/ROTATION ${rot ?? 'VARIMAX'}`]);
}

/** 可以產生 SPSS 語法的分析 */
export const PASTEABLE = new Set(Object.keys(GENERATORS));

export interface Pasted {
  /** SPSS 語法；這項分析沒有對應的語法、或設定還不完整時為 null */
  syntax: string | null;
  /** 與 SPSS 的差異或需要手動調整的地方 */
  notes: string[];
}

/** 把一個分析的設定轉成 SPSS 語法 */
export function spssSyntax(def: AnalysisDef, o: AnalysisOptions, ctx: PasteContext): Pasted {
  const gen = GENERATORS[def.id];
  const notes: string[] = [];
  if (!gen) return { syntax: null, notes: [tx('This analysis has no matching command in the subset of SPSS syntax this app can read')] };
  // 必填的欄位還沒放變數時不產生語法
  for (const s of def.slots) if (!s.optional && s.kind !== 'pairs' && vars(o, s.name).length < (s.min ?? 1)) return { syntax: null, notes: [tx('Specify “{0}” first', tx(s.label))] };
  const syntax = gen(o, ctx, notes);
  return { syntax, notes: syntax ? notes : [tx('Complete the required settings first')] };
}
