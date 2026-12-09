import type { ChartSpec, ChartStyle, Role } from '../engine/types';
import type { AnalysisDef, AnalysisOptions, Built, OptionDef, SlotDef } from './types';

const NUM: Pick<SlotDef, 'accepts' | 'numericOnly' | 'role'> = {
  accepts: ['continuous', 'ordinal'],
  numericOnly: true,
  role: 'numeric',
};
const FAC: Pick<SlotDef, 'accepts' | 'role'> = { accepts: ['nominal', 'ordinal'], role: 'factor' };
const ALL: SlotDef['accepts'] = ['nominal', 'ordinal', 'continuous'];
const q = (name: string) => JSON.stringify(name);

const b = (name: string, label: string, def: boolean, group: string, enabledIf?: string): OptionDef => ({
  name,
  type: 'bool',
  label,
  default: def,
  group,
  enabledIf,
});
const ciWidth = (group: string, name = 'ciWidth', enabledIf = 'ci'): OptionDef => ({
  name,
  type: 'number',
  label: '信賴水準 (%)',
  default: 95,
  min: 50,
  max: 99.9,
  step: 1,
  group,
  enabledIf,
});

export function vars(o: AnalysisOptions, slot: string): string[] {
  const v = o.slots[slot];
  return Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : [];
}

function need(cond: boolean, message: string): Built | null {
  return cond ? null : { kind: 'incomplete', message };
}

/** 預設組裝：slot 與 option 名稱直接對應 jmv 參數 */
export function defaultBuild(def: AnalysisDef, o: AnalysisOptions, extra: Record<string, unknown> = {}, skip: string[] = []): Built {
  const args: Record<string, unknown> = {};
  const roles: Record<string, Role> = {};
  for (const s of def.slots) {
    if (skip.includes(s.name)) continue;
    const vs = vars(o, s.name);
    const min = s.optional ? 0 : (s.min ?? 1);
    if (vs.length < min) {
      return { kind: 'incomplete', message: min > 1 ? `「${s.label}」至少需要 ${min} 個變數` : `請指定「${s.label}」` };
    }
    for (const v of vs) roles[v] = s.role;
    if (vs.length === 0) continue;
    args[s.name] = s.multiple ? vs : vs[0];
  }
  for (const od of def.options) {
    if (skip.includes(od.name)) continue;
    args[od.name] = o.opts[od.name] ?? od.default;
  }
  Object.assign(args, extra);
  return { kind: 'jmv', req: { fn: def.fn!, args, roles, ...(def.pkg ? { pkg: def.pkg } : {}) } };
}

function blocks(o: AnalysisOptions): { blocks: string[][]; covs: string[]; factors: string[] } {
  const c1 = vars(o, 'covs');
  const f1 = vars(o, 'factors');
  const c2 = vars(o, 'covs2').filter((v) => !c1.includes(v));
  const f2 = vars(o, 'factors2').filter((v) => !f1.includes(v));
  const bl = [[...c1, ...f1]];
  if (c2.length + f2.length > 0) bl.push([...c2, ...f2]);
  return { blocks: bl, covs: [...c1, ...c2], factors: [...f1, ...f2] };
}

function buildLogistic(def: AnalysisDef, o: AnalysisOptions, fn: string): Built {
  const dep = vars(o, 'dep');
  const bl = blocks(o);
  const bad = need(dep.length === 1, '請指定「依變數」') ?? need(bl.covs.length + bl.factors.length > 0, '請指定至少一個自變數');
  if (bad) return bad;
  const roles: Record<string, Role> = { [dep[0]]: 'factor' };
  bl.covs.forEach((v) => (roles[v] = 'numeric'));
  bl.factors.forEach((v) => (roles[v] = 'factor'));
  const args: Record<string, unknown> = { dep: dep[0], blocks: bl.blocks };
  if (fn !== 'logRegOrd') args.emmPlots = false;
  if (bl.covs.length) args.covs = bl.covs;
  if (bl.factors.length) args.factors = bl.factors;
  for (const od of def.options) args[od.name] = o.opts[od.name] ?? od.default;
  return { kind: 'jmv', req: { fn, args, roles } };
}

const HYP_IS = [
  { value: 'different', label: '組 1 ≠ 組 2（雙尾）' },
  { value: 'oneGreater', label: '組 1 > 組 2' },
  { value: 'twoGreater', label: '組 1 < 組 2' },
];
const HYP_PS = [
  { value: 'different', label: '測量 1 ≠ 測量 2（雙尾）' },
  { value: 'oneGreater', label: '測量 1 > 測量 2' },
  { value: 'twoGreater', label: '測量 1 < 測量 2' },
];

const ROTATIONS = [
  { value: 'none', label: '不轉軸' },
  { value: 'varimax', label: '最大變異法 Varimax' },
  { value: 'quartimax', label: '四次方最大值法 Quartimax' },
  { value: 'promax', label: 'Promax 斜交' },
  { value: 'oblimin', label: 'Oblimin 斜交' },
  { value: 'simplimax', label: 'Simplimax' },
];

const N_FACTOR = [
  { value: 'parallel', label: '平行分析 (parallel analysis)' },
  { value: 'eigen', label: '特徵值大於門檻' },
  { value: 'fixed', label: '指定個數' },
];

const blockSlots: SlotDef[] = [
  { name: 'covs', label: '自變數（連續）— 區塊 1', multiple: true, ...NUM, optional: true },
  { name: 'factors', label: '自變數（類別）— 區塊 1', multiple: true, ...FAC, optional: true },
  { name: 'covs2', label: '自變數（連續）— 區塊 2', multiple: true, ...NUM, optional: true, hint: '階層迴歸：第二步加入的變數' },
  { name: 'factors2', label: '自變數（類別）— 區塊 2', multiple: true, ...FAC, optional: true },
];

export const ANALYSES: AnalysisDef[] = [
  // ---------------------------------------------------------------- 描述統計
  {
    id: 'descriptives',
    menu: '描述統計',
    title: '描述性統計',
    titleEn: 'Descriptives',
    fn: 'descriptives',
    phase: 1,
    slots: [
      { name: 'vars', label: '變數', multiple: true, accepts: ['continuous', 'ordinal', 'nominal'], role: 'auto' },
      { name: 'splitBy', label: '分組變數', multiple: true, ...FAC, optional: true },
    ],
    options: [
      b('n', '個數 N', true, '樣本'),
      b('missing', '遺漏值個數', true, '樣本'),
      b('mean', '平均數 Mean', true, '集中趨勢'),
      b('median', '中位數 Median', true, '集中趨勢'),
      b('mode', '眾數 Mode', false, '集中趨勢'),
      b('sum', '總和 Sum', false, '集中趨勢'),
      b('sd', '標準差 SD', true, '離散程度'),
      b('variance', '變異數 Variance', false, '離散程度'),
      b('range', '全距 Range', false, '離散程度'),
      b('min', '最小值', true, '離散程度'),
      b('max', '最大值', true, '離散程度'),
      b('iqr', '四分位距 IQR', false, '離散程度'),
      b('se', '平均數標準誤 SE', false, '離散程度'),
      b('ci', '平均數信賴區間', false, '離散程度'),
      b('pcEqGr', '四分位數 Quartiles', false, '百分位數'),
      b('skew', '偏態 Skewness', false, '分配形狀'),
      b('kurt', '峰度 Kurtosis', false, '分配形狀'),
      b('sw', 'Shapiro-Wilk 常態性檢定', false, '分配形狀'),
      b('hist', '直方圖', false, '圖表'),
      b('dens', '密度曲線', false, '圖表'),
      b('box', '盒鬚圖', false, '圖表'),
      b('bar', '長條圖（類別變數）', false, '圖表'),
      b('qq', 'Q-Q 圖', false, '圖表'),
    ],
    build(o) {
      return defaultBuild(this, o, { pcNEqGr: 4, freq: false });
    },
    explain:
      '平均數與標準差描述連續變數的集中與離散程度；偏態與峰度接近 0 表示分配接近常態。Shapiro-Wilk 檢定的 p 值小於 .05 時，表示資料顯著偏離常態分配。',
  },
  {
    id: 'frequencies',
    menu: '描述統計',
    title: '次數分配',
    titleEn: 'Frequencies',
    fn: 'descriptives',
    phase: 1,
    slots: [{ name: 'vars', label: '變數（名義或次序）', multiple: true, ...FAC }],
    options: [b('bar', '長條圖', false, '圖表'), b('mode', '眾數 Mode', false, '統計量')],
    build(o) {
      return defaultBuild(this, o, {
        freq: true,
        n: true,
        missing: true,
        mean: false,
        median: false,
        sd: false,
        min: false,
        max: false,
      });
    },
    explain: '次數分配表列出每個類別的個數、百分比與累積百分比。',
  },

  // ------------------------------------------------------------------ t 檢定
  {
    id: 'ttestOneS',
    menu: 't 檢定',
    title: '單一樣本 t 檢定',
    titleEn: 'One Sample T-Test',
    fn: 'ttestOneS',
    phase: 1,
    slots: [{ name: 'vars', label: '檢定變數', multiple: true, ...NUM }],
    options: [
      { name: 'testValue', type: 'number', label: '檢定值', default: 0, step: 1, group: '假設' },
      {
        name: 'hypothesis',
        type: 'choice',
        label: '對立假設',
        default: 'dt',
        choices: [
          { value: 'dt', label: '≠ 檢定值（雙尾）' },
          { value: 'gt', label: '> 檢定值' },
          { value: 'lt', label: '< 檢定值' },
        ],
        group: '假設',
      },
      b('students', "Student's t", true, '檢定'),
      b('wilcoxon', 'Wilcoxon 符號等級檢定', false, '檢定'),
      b('meanDiff', '平均差', true, '附加統計量'),
      b('ci', '平均差的信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
      b('effectSize', "效果量 Cohen's d", true, '附加統計量'),
      b('desc', '描述統計', true, '附加統計量'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      b('plots', '平均數圖', false, '圖表'),
    ],
    explain: '檢定樣本平均數是否與指定的檢定值不同。p 值小於 .05 時拒絕「母體平均數等於檢定值」的虛無假設。',
  },
  {
    id: 'ttestIS',
    menu: 't 檢定',
    title: '獨立樣本 t 檢定',
    titleEn: 'Independent Samples T-Test',
    fn: 'ttestIS',
    phase: 1,
    slots: [
      { name: 'vars', label: '依變數', multiple: true, ...NUM },
      { name: 'group', label: '分組變數（恰好兩組）', multiple: false, ...FAC },
    ],
    options: [
      b('students', "Student's t（假設變異數相等）", true, '檢定'),
      b('welchs', "Welch's t（不假設變異數相等）", true, '檢定'),
      b('mann', 'Mann-Whitney U', false, '檢定'),
      { name: 'hypothesis', type: 'choice', label: '對立假設', default: 'different', choices: HYP_IS, group: '假設' },
      b('meanDiff', '平均差與標準誤', true, '附加統計量'),
      b('ci', '平均差的信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
      b('effectSize', "效果量 Cohen's d", true, '附加統計量'),
      b('desc', '組別描述統計', true, '附加統計量'),
      b('eqv', '變異數同質性檢定 Levene', true, '假設檢查'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      b('plots', '平均數圖', false, '圖表'),
    ],
    explain:
      '比較兩個獨立組別的平均數。先看 Levene 檢定：p ≥ .05 可採用 Student\'s t；p < .05 表示兩組變異數不相等，應採用 Welch\'s t。',
  },
  {
    id: 'ttestPS',
    menu: 't 檢定',
    title: '成對樣本 t 檢定',
    titleEn: 'Paired Samples T-Test',
    fn: 'ttestPS',
    phase: 1,
    slots: [{ name: 'pairs', label: '成對變數', multiple: true, ...NUM, kind: 'pairs' }],
    options: [
      b('students', "Student's t", true, '檢定'),
      b('wilcoxon', 'Wilcoxon 符號等級檢定', false, '檢定'),
      { name: 'hypothesis', type: 'choice', label: '對立假設', default: 'different', choices: HYP_PS, group: '假設' },
      b('meanDiff', '平均差與標準誤', true, '附加統計量'),
      b('ci', '平均差的信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
      b('effectSize', "效果量 Cohen's d", true, '附加統計量'),
      b('desc', '描述統計', true, '附加統計量'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      b('plots', '平均數圖', false, '圖表'),
    ],
    build(o) {
      const raw = (o.slots.pairs ?? []) as { i1: string | null; i2: string | null }[];
      const pairs = raw.filter((p) => p && typeof p === 'object' && p.i1 && p.i2) as { i1: string; i2: string }[];
      if (pairs.length === 0) return { kind: 'incomplete', message: '請指定至少一組成對變數（各選兩個變數）' };
      const roles: Record<string, Role> = {};
      for (const p of pairs) {
        roles[p.i1] = 'numeric';
        roles[p.i2] = 'numeric';
      }
      const args: Record<string, unknown> = { pairs };
      for (const od of this.options) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'ttestPS', args, roles } };
    },
    explain: '比較同一批受試者在兩次測量上的平均數差異，例如前測與後測。',
  },

  // -------------------------------------------------------------- 變異數分析
  {
    id: 'anovaOneW',
    menu: '變異數分析',
    title: '單因子變異數分析',
    titleEn: 'One-Way ANOVA',
    fn: 'anovaOneW',
    phase: 1,
    slots: [
      { name: 'deps', label: '依變數', multiple: true, ...NUM },
      { name: 'group', label: '分組變數（因子）', multiple: false, ...FAC },
    ],
    options: [
      b('fishers', "Fisher's F（假設變異數相等）", true, '檢定'),
      b('welchs', "Welch's F（不假設變異數相等）", true, '檢定'),
      b('desc', '組別描述統計', true, '附加統計量'),
      b('descPlot', '平均數圖', false, '附加統計量'),
      b('eqv', '變異數同質性檢定 Levene', true, '假設檢查'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      {
        name: 'phMethod',
        type: 'choice',
        label: '事後比較',
        default: 'none',
        choices: [
          { value: 'none', label: '不做' },
          { value: 'tukey', label: 'Tukey（變異數相等）' },
          { value: 'gamesHowell', label: 'Games-Howell（變異數不等）' },
        ],
        group: '事後比較',
      },
      b('phMeanDif', '平均差', true, '事後比較', 'phMethod!=none'),
      b('phSig', '顯著性 p 值', true, '事後比較', 'phMethod!=none'),
      b('phTest', '檢定統計量與自由度', false, '事後比較', 'phMethod!=none'),
      b('phFlag', '標示顯著的比較', false, '事後比較', 'phMethod!=none'),
      {
        name: 'phExtra',
        type: 'multi',
        label: '其他事後比較（假設變異數相等）',
        default: [],
        choices: [
          { value: 'lsd', label: 'LSD（不校正）' },
          { value: 'bonferroni', label: 'Bonferroni' },
          { value: 'sidak', label: 'Sidak' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'snk', label: 'S-N-K（同質子集）' },
          { value: 'duncan', label: 'Duncan（同質子集）' },
          { value: 'dunnett', label: 'Dunnett（各組與控制組比較）' },
        ],
        group: '事後比較',
      },
      {
        name: 'dunnettRef',
        type: 'choice',
        label: 'Dunnett 的控制組',
        default: 'last',
        choices: [
          { value: 'last', label: '最後一組' },
          { value: 'first', label: '第一組' },
        ],
        group: '事後比較',
      },
    ],
    build(o) {
      const built = defaultBuild(this, o, {}, ['phExtra', 'dunnettRef']);
      const extra = (o.opts.phExtra as string[] | undefined) ?? [];
      if (built.kind === 'jmv' && extra.length)
        built.req.extra = [{ fn: 'posthoc', args: { deps: vars(o, 'deps'), group: vars(o, 'group')[0], methods: extra, dunnettRef: o.opts.dunnettRef ?? 'last' } }];
      return built;
    },
    syntaxExtra: (o) => {
      const extra = (o.opts.phExtra as string[] | undefined) ?? [];
      const g = vars(o, 'group')[0];
      return vars(o, 'deps')
        .flatMap((y) =>
          extra.map((m) =>
            m === 'snk' || m === 'duncan'
              ? `# ${m === 'snk' ? 'S-N-K' : 'Duncan'} 同質子集：R 沒有內建函數，本系統以 ptukey() 依 SPSS 的定義計算（調和平均數樣本數）`
              : m === 'dunnett'
                ? `local({ d <- data.frame(y = data[[${q(y)}]], g = factor(data[[${q(g)}]])); summary(multcomp::glht(aov(y ~ g, d), linfct = multcomp::mcp(g = "Dunnett"))) })  # Dunnett（multcomp 以第一組為控制組）`
                : m === 'lsd' || m === 'bonferroni'
              ? `pairwise.t.test(data[[${q(y)}]], data[[${q(g)}]], p.adjust.method = "${m === 'lsd' ? 'none' : 'bonferroni'}")  # ${m === 'lsd' ? 'LSD' : 'Bonferroni'}`
              : m === 'scheffe'
                ? `local({ d <- data.frame(y = data[[${q(y)}]], g = factor(data[[${q(g)}]])); pairs(emmeans::emmeans(aov(y ~ g, d), "g"), adjust = "scheffe") })  # Scheffé`
                : `local({ d <- data.frame(y = data[[${q(y)}]], g = factor(data[[${q(g)}]])); pairs(emmeans::emmeans(aov(y ~ g, d), "g"), adjust = "sidak") })  # Sidak`,
          ),
        )
        .join('\n');
    },
    explain:
      '比較三組以上的平均數。F 檢定顯著（p < .05）只表示至少有一組不同，需再用事後比較找出哪幾組之間有差異。LSD 不校正多重比較，最容易顯著；Bonferroni 與 Scheffé 較保守。S-N-K 與 Duncan 以「同質子集」呈現：列在同一欄的組別彼此沒有顯著差異。Dunnett 只比較各組與控制組。',
  },
  {
    id: 'anova',
    menu: '變異數分析',
    title: '多因子變異數分析／共變數分析',
    titleEn: 'ANOVA / ANCOVA',
    fn: 'ANOVA',
    phase: 2,
    slots: [
      { name: 'dep', label: '依變數', multiple: false, ...NUM },
      { name: 'factors', label: '固定因子', multiple: true, ...FAC },
      { name: 'covs', label: '共變數（放入即為 ANCOVA）', multiple: true, ...NUM, optional: true },
    ],
    options: [
      b('interactions', '包含因子間的交互作用', true, '模型'),
      {
        name: 'ss',
        type: 'choice',
        label: '平方和類型',
        default: '3',
        choices: [
          { value: '1', label: '型 I' },
          { value: '2', label: '型 II' },
          { value: '3', label: '型 III（與 SPSS 預設相同）' },
        ],
        group: '模型',
      },
      b('modelTest', '整體模型檢定', false, '模型'),
      {
        name: 'effectSize',
        type: 'multi',
        label: '效果量',
        default: ['partEta'],
        choices: [
          { value: 'eta', label: 'η²' },
          { value: 'partEta', label: '偏 η²' },
          { value: 'omega', label: 'ω²' },
        ],
        group: '效果量',
      },
      b('homo', '變異數同質性檢定 Levene', false, '假設檢查'),
      b('norm', '殘差常態性檢定', false, '假設檢查'),
      b('qq', '殘差 Q-Q 圖', false, '假設檢查'),
      b('postHoc', '對每個因子做事後比較', false, '事後比較'),
      {
        name: 'postHocCorr',
        type: 'multi',
        label: '校正方法',
        default: ['tukey'],
        choices: [
          { value: 'none', label: '不校正' },
          { value: 'tukey', label: 'Tukey' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'bonf', label: 'Bonferroni' },
          { value: 'holm', label: 'Holm' },
        ],
        group: '事後比較',
        enabledIf: 'postHoc',
      },
      b('emm', '估計邊際平均數', false, '估計邊際平均數'),
      b('emmInteraction', '包含因子組合（交互作用）的邊際平均數', false, '估計邊際平均數', 'emm'),
      b('emmPlots', '邊際平均數圖', true, '估計邊際平均數', 'emm'),
      b('emmTables', '邊際平均數表', true, '估計邊際平均數', 'emm'),
    ],
    build(o) {
      const dep = vars(o, 'dep');
      const factors = vars(o, 'factors');
      const covs = vars(o, 'covs');
      const bad = need(dep.length === 1, '請指定「依變數」') ?? need(factors.length >= 1, '請指定至少一個「固定因子」');
      if (bad) return bad;
      const roles: Record<string, Role> = { [dep[0]]: 'numeric' };
      factors.forEach((f) => (roles[f] = 'factor'));
      covs.forEach((c) => (roles[c] = 'numeric'));
      const g = <T,>(k: string, d: T): T => (o.opts[k] as T) ?? d;
      const args: Record<string, unknown> = {
        dep: dep[0],
        factors,
        ss: g('ss', '3'),
        modelTest: g('modelTest', false),
        effectSize: g('effectSize', ['partEta']),
        homo: g('homo', false),
        norm: g('norm', false),
        qq: g('qq', false),
      };
      if (covs.length) args.covs = covs;
      if (!g('interactions', true)) args.modelTerms = [...factors, ...covs].map((t) => [t]);
      if (g('postHoc', false)) {
        args.postHoc = factors.map((f) => [f]);
        const corr = g('postHocCorr', ['tukey']);
        args.postHocCorr = corr.length ? corr : ['tukey'];
      }
      if (g('emm', false)) {
        args.emMeans = factors.map((f) => [f]);
        if (g('emmInteraction', false) && factors.length >= 2) (args.emMeans as string[][]).push(factors.slice(0, 3));
        args.emmPlots = g('emmPlots', true);
        args.emmTables = g('emmTables', true);
      } else {
        args.emmPlots = false;
      }
      return { kind: 'jmv', req: { fn: covs.length ? 'ancova' : 'ANOVA', args, roles } };
    },
    explain:
      '同時檢驗多個因子的主要效果與交互作用。交互作用顯著時，主要效果的解釋須保留，應進一步檢視單純主要效果。放入共變數即為共變數分析 (ANCOVA)。',
  },
  {
    id: 'anovaRM',
    menu: '變異數分析',
    title: '重複量數變異數分析',
    titleEn: 'Repeated Measures ANOVA',
    fn: 'anovaRM',
    phase: 2,
    slots: [
      { name: 'rmVars', label: '重複量數（依測量順序放入）', multiple: true, ...NUM, min: 2 },
      { name: 'bs', label: '受試者間因子', multiple: true, ...FAC, optional: true },
    ],
    options: [
      { name: 'rmLabel', type: 'text', label: '受試者內因子名稱', default: '測量', group: '模型' },
      {
        name: 'effectSize',
        type: 'multi',
        label: '效果量',
        default: ['partEta'],
        choices: [
          { value: 'eta', label: 'η²' },
          { value: 'partEta', label: '偏 η²' },
          { value: 'ges', label: '廣義 η²' },
          { value: 'omega', label: 'ω²' },
        ],
        group: '效果量',
      },
      b('spherTests', 'Mauchly 球形檢定', true, '假設檢查'),
      {
        name: 'spherCorr',
        type: 'multi',
        label: '球形校正',
        default: ['none', 'GG', 'HF'],
        choices: [
          { value: 'none', label: '不校正' },
          { value: 'GG', label: 'Greenhouse-Geisser' },
          { value: 'HF', label: 'Huynh-Feldt' },
        ],
        group: '假設檢查',
      },
      b('leveneTest', '變異數同質性檢定 Levene', false, '假設檢查'),
      b('postHoc', '受試者內因子的事後比較', false, '事後比較'),
      {
        name: 'postHocCorr',
        type: 'multi',
        label: '校正方法',
        default: ['bonf'],
        choices: [
          { value: 'none', label: '不校正' },
          { value: 'tukey', label: 'Tukey' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'bonf', label: 'Bonferroni' },
          { value: 'holm', label: 'Holm' },
        ],
        group: '事後比較',
        enabledIf: 'postHoc',
      },
      b('emm', '估計邊際平均數', false, '估計邊際平均數'),
      b('emmPlots', '邊際平均數圖', true, '估計邊際平均數', 'emm'),
      b('emmTables', '邊際平均數表', true, '估計邊際平均數', 'emm'),
      b('groupSumm', '樣本數摘要', false, '附加統計量'),
    ],
    build(o) {
      const rmVars = vars(o, 'rmVars');
      const bs = vars(o, 'bs');
      const bad = need(rmVars.length >= 2, '「重複量數」至少需要 2 個變數');
      if (bad) return bad;
      const g = <T,>(k: string, d: T): T => (o.opts[k] as T) ?? d;
      const label = String(g('rmLabel', '測量')).trim() || '測量';
      const roles: Record<string, Role> = {};
      rmVars.forEach((v) => (roles[v] = 'numeric'));
      bs.forEach((v) => (roles[v] = 'factor'));
      const corr = g('spherCorr', ['none', 'GG', 'HF']);
      const args: Record<string, unknown> = {
        rm: [{ label, levels: rmVars }],
        rmCells: rmVars.map((v) => ({ measure: v, cell: [v] })),
        // rmTerms 只列受試者內的項；與受試者間因子的交互作用由 jmv 自動加入
        rmTerms: [[label]],
        effectSize: g('effectSize', ['partEta']),
        spherTests: g('spherTests', true),
        spherCorr: corr.length ? corr : ['none'],
        leveneTest: g('leveneTest', false) && bs.length > 0,
        groupSumm: g('groupSumm', false),
      };
      if (bs.length) {
        args.bs = bs;
        // 完整因子設計：受試者間因子的所有主要效果與交互作用
        const combos: string[][] = [];
        const n = bs.length;
        for (let mask = 1; mask < 1 << n; mask++) combos.push(bs.filter((_, i) => mask & (1 << i)));
        combos.sort((a, c) => a.length - c.length);
        args.bsTerms = combos;
      }
      if (g('postHoc', false)) {
        args.postHoc = [[label]];
        const pc = g('postHocCorr', ['bonf']);
        args.postHocCorr = pc.length ? pc : ['bonf'];
      }
      if (g('emm', false)) {
        args.emMeans = [[label]];
        args.emmPlots = g('emmPlots', true);
        args.emmTables = g('emmTables', true);
      } else {
        args.emmPlots = false;
      }
      return { kind: 'jmv', req: { fn: 'anovaRM', args, roles } };
    },
    explain:
      '比較同一批受試者在三次以上測量的平均數。Mauchly 檢定顯著（p < .05）表示違反球形假設，應改看 Greenhouse-Geisser 或 Huynh-Feldt 校正後的結果。',
  },

  // -------------------------------------------------------------- 相關與迴歸
  {
    id: 'corrMatrix',
    menu: '相關與迴歸',
    title: '相關分析',
    titleEn: 'Correlation Matrix',
    fn: 'corrMatrix',
    phase: 1,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, min: 2 }],
    options: [
      b('pearson', 'Pearson 積差相關', true, '相關係數'),
      b('spearman', 'Spearman 等級相關', false, '相關係數'),
      b('kendall', "Kendall's tau-b", false, '相關係數'),
      {
        name: 'hypothesis',
        type: 'choice',
        label: '對立假設',
        default: 'corr',
        choices: [
          { value: 'corr', label: '有相關（雙尾）' },
          { value: 'pos', label: '正相關' },
          { value: 'neg', label: '負相關' },
        ],
        group: '假設',
      },
      b('sig', '顯著性 p 值', true, '附加統計量'),
      b('flag', '標示顯著的相關（* ** ***）', true, '附加統計量'),
      b('n', '樣本數 N', true, '附加統計量'),
      b('ci', '信賴區間（Pearson）', false, '附加統計量'),
      ciWidth('附加統計量'),
      b('plots', '相關矩陣圖', false, '圖表'),
    ],
    explain:
      '相關係數 r 介於 -1 與 1 之間，絕對值愈大表示線性關係愈強。相關不代表因果。資料為次序尺度或明顯偏離常態時，建議使用 Spearman 等級相關。',
  },
  {
    id: 'linReg',
    menu: '相關與迴歸',
    title: '線性迴歸',
    titleEn: 'Linear Regression',
    fn: 'linReg',
    phase: 2,
    slots: [{ name: 'dep', label: '依變數', multiple: false, ...NUM }, ...blockSlots],
    options: [
      b('r', 'R', true, '模型適配'),
      b('r2', 'R²', true, '模型適配'),
      b('r2Adj', '調整後 R²', true, '模型適配'),
      b('modelTest', '整體模型 F 檢定', true, '模型適配'),
      b('aic', 'AIC', false, '模型適配'),
      b('bic', 'BIC', false, '模型適配'),
      b('rmse', 'RMSE', false, '模型適配'),
      b('anova', '各自變數的 ANOVA 檢定', false, '係數'),
      b('stdEst', '標準化係數 β', true, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      ciWidth('係數'),
      b('collin', '共線性診斷 VIF、允差', false, '假設檢查'),
      b('durbin', 'Durbin-Watson 自我相關檢定', false, '假設檢查'),
      b('norm', '殘差常態性檢定', false, '假設檢查'),
      b('qqPlot', '殘差 Q-Q 圖', false, '假設檢查'),
      b('resPlots', '殘差圖', false, '假設檢查'),
      b('cooks', "Cook's 距離摘要", false, '假設檢查'),
    ],
    build(o) {
      const dep = vars(o, 'dep');
      const bl = blocks(o);
      const bad = need(dep.length === 1, '請指定「依變數」') ?? need(bl.covs.length + bl.factors.length > 0, '請指定至少一個自變數');
      if (bad) return bad;
      const roles: Record<string, Role> = { [dep[0]]: 'numeric' };
      bl.covs.forEach((v) => (roles[v] = 'numeric'));
      bl.factors.forEach((v) => (roles[v] = 'factor'));
      const args: Record<string, unknown> = { dep: dep[0], blocks: bl.blocks, emmPlots: false };
      if (bl.covs.length) args.covs = bl.covs;
      if (bl.factors.length) args.factors = bl.factors;
      for (const od of this.options) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'linReg', args, roles } };
    },
    explain:
      'R² 表示自變數能解釋依變數變異的比例。係數 B 表示自變數每增加一單位，依變數的預期變化量；標準化係數 β 可比較各自變數的相對重要性。VIF 大於 10 時表示有嚴重共線性。逐步、向前、向後選取法請改用「迴歸 → 線性（逐步選取）」。',
  },
  {
    id: 'logRegBin',
    menu: '相關與迴歸',
    title: '二元邏輯斯迴歸',
    titleEn: 'Binomial Logistic Regression',
    fn: 'logRegBin',
    phase: 2,
    slots: [{ name: 'dep', label: '依變數（兩個類別）', multiple: false, accepts: ['nominal', 'ordinal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', '離差 Deviance', true, '模型適配'),
      b('aic', 'AIC', true, '模型適配'),
      b('bic', 'BIC', false, '模型適配'),
      b('modelTest', '整體模型 χ² 檢定', true, '模型適配'),
      {
        name: 'pseudoR2',
        type: 'multi',
        label: '擬 R²',
        default: ['r2mf', 'r2cs', 'r2n'],
        choices: [
          { value: 'r2mf', label: 'McFadden' },
          { value: 'r2cs', label: 'Cox & Snell' },
          { value: 'r2n', label: 'Nagelkerke' },
          { value: 'r2t', label: 'Tjur' },
        ],
        group: '模型適配',
      },
      b('omni', '各自變數的概似比檢定', false, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      b('OR', '勝算比 Odds ratio', true, '係數'),
      b('ciOR', '勝算比的信賴區間', true, '係數', 'OR'),
      b('class', '分類表', true, '預測'),
      b('acc', '正確率 Accuracy', true, '預測'),
      b('spec', '特異度 Specificity', false, '預測'),
      b('sens', '敏感度 Sensitivity', false, '預測'),
      b('auc', 'AUC', true, '預測'),
      b('rocPlot', 'ROC 曲線', false, '預測'),
      { name: 'cutOff', type: 'number', label: '分類切點', default: 0.5, min: 0.01, max: 0.99, step: 0.05, group: '預測' },
      b('collin', '共線性診斷', false, '假設檢查'),
    ],
    build(o) {
      const dep = vars(o, 'dep');
      const bl = blocks(o);
      const bad = need(dep.length === 1, '請指定「依變數」') ?? need(bl.covs.length + bl.factors.length > 0, '請指定至少一個自變數');
      if (bad) return bad;
      const roles: Record<string, Role> = { [dep[0]]: 'factor' };
      bl.covs.forEach((v) => (roles[v] = 'numeric'));
      bl.factors.forEach((v) => (roles[v] = 'factor'));
      const args: Record<string, unknown> = { dep: dep[0], blocks: bl.blocks, emmPlots: false };
      if (bl.covs.length) args.covs = bl.covs;
      if (bl.factors.length) args.factors = bl.factors;
      for (const od of this.options) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'logRegBin', args, roles } };
    },
    explain:
      '依變數為二分類別時使用。勝算比 (odds ratio) 大於 1 表示自變數增加時事件發生的勝算提高。分類表與 AUC 用來評估模型的預測能力。',
  },

  // -------------------------------------------------------------- 量表與因素
  {
    id: 'reliability',
    menu: '量表與因素',
    title: '信度分析',
    titleEn: 'Reliability Analysis',
    fn: 'reliability',
    phase: 2,
    slots: [
      { name: 'vars', label: '題項', multiple: true, ...NUM, min: 2 },
      { name: 'revItems', label: '反向題（需同時在題項中）', multiple: true, ...NUM, optional: true },
    ],
    options: [
      b('alphaScale', "Cronbach's α", true, '量表統計量'),
      b('omegaScale', "McDonald's ω", true, '量表統計量'),
      b('meanScale', '平均數', false, '量表統計量'),
      b('sdScale', '標準差', false, '量表統計量'),
      b('alphaItems', '刪除該題後的 α', true, '項目統計量'),
      b('omegaItems', '刪除該題後的 ω', false, '項目統計量'),
      b('itemRestCor', '項目與其餘總分相關', true, '項目統計量'),
      b('meanItems', '平均數', false, '項目統計量'),
      b('sdItems', '標準差', false, '項目統計量'),
    ],
    build(o) {
      const items = vars(o, 'vars');
      const rev = vars(o, 'revItems').filter((v) => items.includes(v));
      const built = defaultBuild(this, o, {}, ['revItems']);
      if (built.kind === 'jmv' && rev.length) built.req.args.revItems = rev;
      return built;
    },
    explain:
      "Cronbach's α 衡量量表的內部一致性，一般以 .70 以上為可接受。「刪除該題後的 α」若明顯高於整體 α，表示該題與其他題目不一致，可考慮刪除或檢查是否為反向題。",
  },
  {
    id: 'efa',
    menu: '量表與因素',
    title: '探索性因素分析',
    titleEn: 'Exploratory Factor Analysis',
    fn: 'efa',
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, min: 3 }],
    options: [
      {
        name: 'extraction',
        type: 'choice',
        label: '萃取方法',
        default: 'pa',
        choices: [
          { value: 'pa', label: '主軸因素法 Principal axis' },
          { value: 'minres', label: '最小殘差法 Minimum residual' },
          { value: 'ml', label: '最大概似法 Maximum likelihood' },
        ],
        group: '方法',
      },
      { name: 'rotation', type: 'choice', label: '轉軸方法', default: 'varimax', choices: ROTATIONS, group: '方法' },
      { name: 'nFactorMethod', type: 'choice', label: '因素個數', default: 'eigen', choices: N_FACTOR, group: '因素個數' },
      { name: 'minEigen', type: 'number', label: '特徵值門檻', default: 1, min: 0, step: 0.1, group: '因素個數', enabledIf: 'nFactorMethod=eigen' },
      { name: 'nFactors', type: 'number', label: '指定因素個數', default: 1, min: 1, step: 1, group: '因素個數', enabledIf: 'nFactorMethod=fixed' },
      { name: 'hideLoadings', type: 'number', label: '隱藏低於此值的負荷量', default: 0.3, min: 0, max: 1, step: 0.05, group: '顯示' },
      b('sortLoadings', '依負荷量大小排序', false, '顯示'),
      b('factorSummary', '解釋變異量', true, '附加統計量'),
      b('eigen', '初始特徵值', false, '附加統計量'),
      b('factorCor', '因素間相關', false, '附加統計量'),
      b('modelFit', '模型適配指標', false, '附加統計量'),
      b('kmo', 'KMO 取樣適切性', true, '假設檢查'),
      b('bartlett', 'Bartlett 球形檢定', true, '假設檢查'),
      b('screePlot', '陡坡圖', false, '圖表'),
    ],
    explain:
      'KMO 大於 .60 且 Bartlett 球形檢定顯著，表示資料適合進行因素分析。因素負荷量的絕對值愈大，表示題項與該因素的關係愈強；獨特性 (uniqueness) 等於 1 減去共同性。',
  },
  {
    id: 'pca',
    menu: '量表與因素',
    title: '主成分分析',
    titleEn: 'Principal Component Analysis',
    fn: 'pca',
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, min: 3 }],
    options: [
      { name: 'rotation', type: 'choice', label: '轉軸方法', default: 'varimax', choices: ROTATIONS, group: '方法' },
      { name: 'nFactorMethod', type: 'choice', label: '成分個數', default: 'eigen', choices: N_FACTOR, group: '成分個數' },
      { name: 'minEigen', type: 'number', label: '特徵值門檻', default: 1, min: 0, step: 0.1, group: '成分個數', enabledIf: 'nFactorMethod=eigen' },
      { name: 'nFactors', type: 'number', label: '指定成分個數', default: 1, min: 1, step: 1, group: '成分個數', enabledIf: 'nFactorMethod=fixed' },
      { name: 'hideLoadings', type: 'number', label: '隱藏低於此值的負荷量', default: 0.3, min: 0, max: 1, step: 0.05, group: '顯示' },
      b('sortLoadings', '依負荷量大小排序', false, '顯示'),
      b('factorSummary', '解釋變異量', true, '附加統計量'),
      b('eigen', '初始特徵值', false, '附加統計量'),
      b('factorCor', '成分間相關', false, '附加統計量'),
      b('kmo', 'KMO 取樣適切性', true, '假設檢查'),
      b('bartlett', 'Bartlett 球形檢定', true, '假設檢查'),
      b('screePlot', '陡坡圖', false, '圖表'),
    ],
    explain: '主成分分析把多個相關的變數濃縮成少數幾個成分。通常保留特徵值大於 1 的成分，或參考陡坡圖的轉折點。',
  },

  // ---------------------------------------------------------------- 類別資料
  {
    id: 'propTestN',
    menu: '類別資料',
    title: '卡方適合度檢定',
    titleEn: 'χ² Goodness of Fit',
    fn: 'propTestN',
    phase: 1,
    slots: [{ name: 'var', label: '變數', multiple: false, ...FAC }],
    options: [
      b('expected', '期望次數', true, '附加統計量'),
      {
        name: 'ratio',
        type: 'text',
        label: '期望比例（依類別順序，以逗號分隔；留白表示各類別相等）',
        default: '',
        placeholder: '例如 1,1,2',
        group: '期望比例',
      },
    ],
    build(o) {
      const v = vars(o, 'var');
      const bad = need(v.length === 1, '請指定「變數」');
      if (bad) return bad;
      const args: Record<string, unknown> = { var: v[0], expected: o.opts.expected ?? true };
      const txt = String(o.opts.ratio ?? '').trim();
      if (txt) {
        const nums = txt.split(/[,，\s]+/).filter(Boolean).map(Number);
        if (nums.some((x) => !Number.isFinite(x) || x <= 0)) return { kind: 'incomplete', message: '期望比例必須是以逗號分隔的正數，例如 1,1,2' };
        args.ratio = nums;
      }
      return { kind: 'jmv', req: { fn: 'propTestN', args, roles: { [v[0]]: 'factor' } } };
    },
    explain: '檢定一個類別變數的觀察次數分配是否符合期望比例。',
  },
  {
    id: 'contTables',
    menu: '類別資料',
    title: '卡方獨立性檢定',
    titleEn: 'χ² Test of Association',
    fn: 'contTables',
    phase: 1,
    slots: [
      { name: 'rows', label: '列變數', multiple: false, ...FAC },
      { name: 'cols', label: '欄變數', multiple: false, ...FAC },
      { name: 'layers', label: '分層變數', multiple: true, ...FAC, optional: true },
    ],
    options: [
      b('chiSq', 'χ² 檢定', true, '檢定'),
      b('chiSqCorr', 'χ² 連續性校正 (Yates)', false, '檢定'),
      b('likeRat', '概似比檢定', false, '檢定'),
      b('fisher', 'Fisher 精確檢定', false, '檢定'),
      b('phiCra', "Phi 與 Cramér's V", true, '關聯強度'),
      b('contCoef', '列聯係數', false, '關聯強度'),
      b('obs', '觀察次數', true, '儲存格'),
      b('exp', '期望次數', false, '儲存格'),
      b('pcRow', '列百分比', false, '儲存格'),
      b('pcCol', '欄百分比', false, '儲存格'),
      b('pcTot', '總百分比', false, '儲存格'),
      b('barplot', '長條圖', false, '圖表'),
    ],
    explain:
      "檢定兩個類別變數是否有關聯。有超過 20% 的儲存格期望次數小於 5 時，χ² 檢定不可靠，2×2 表可改用 Fisher 精確檢定。Cramér's V 表示關聯強度，介於 0 與 1 之間。",
  },


  // ------------------------------------------------------------ 無母數與其他
  {
    id: 'anovaNP',
    menu: '變異數分析',
    title: 'Kruskal-Wallis 檢定',
    titleEn: 'Kruskal-Wallis (One-Way ANOVA, Non-parametric)',
    fn: 'anovaNP',
    phase: 2,
    slots: [
      { name: 'deps', label: '依變數', multiple: true, ...NUM },
      { name: 'group', label: '分組變數', multiple: false, ...FAC },
    ],
    options: [
      b('es', '效果量 ε²', true, '附加統計量'),
      b('pairs', '成對比較 (DSCF)', false, '事後比較'),
      b('pairsDunn', '成對比較 (Dunn)', false, '事後比較'),
    ],
    explain: '依變數不符合常態或為次序尺度時，用來比較三組以上的分配是否相同，是單因子變異數分析的無母數替代方法。',
  },
  {
    id: 'anovaRMNP',
    menu: '變異數分析',
    title: 'Friedman 檢定',
    titleEn: 'Friedman (Repeated Measures, Non-parametric)',
    fn: 'anovaRMNP',
    phase: 2,
    slots: [{ name: 'measures', label: '重複量數', multiple: true, ...NUM, min: 2 }],
    options: [b('pairs', '成對比較 (Durbin-Conover)', false, '事後比較'), b('desc', '描述統計', true, '附加統計量'), b('plots', '描述統計圖', false, '圖表')],
    explain: '同一批受試者有三次以上測量、資料不符合常態或為次序尺度時使用，是重複量數變異數分析的無母數替代方法。',
  },
  {
    id: 'corrPart',
    menu: '相關與迴歸',
    title: '偏相關（淨相關）',
    titleEn: 'Partial Correlation',
    fn: 'corrPart',
    phase: 2,
    slots: [
      { name: 'vars', label: '變數', multiple: true, ...NUM, min: 2 },
      { name: 'controls', label: '控制變數', multiple: true, ...NUM },
    ],
    options: [
      b('pearson', 'Pearson', true, '相關係數'),
      b('spearman', 'Spearman', false, '相關係數'),
      b('kendall', "Kendall's tau-b", false, '相關係數'),
      {
        name: 'type',
        type: 'choice',
        label: '類型',
        default: 'part',
        choices: [
          { value: 'part', label: '偏相關 Partial' },
          { value: 'semi', label: '部分相關 Semipartial' },
        ],
        group: '相關係數',
      },
      b('sig', '顯著性 p 值', true, '附加統計量'),
      b('flag', '標示顯著的相關', true, '附加統計量'),
      b('n', '樣本數 N', true, '附加統計量'),
    ],
    explain: '偏相關是排除控制變數的影響之後，兩個變數之間的相關。若偏相關明顯小於原本的相關，表示原本的關係有一部分來自控制變數。',
  },
  {
    id: 'logRegMulti',
    menu: '相關與迴歸',
    title: '多項式邏輯斯迴歸',
    titleEn: 'Multinomial Logistic Regression',
    fn: 'logRegMulti',
    phase: 2,
    slots: [{ name: 'dep', label: '依變數（三個以上類別）', multiple: false, accepts: ['nominal', 'ordinal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', '離差 Deviance', true, '模型適配'),
      b('aic', 'AIC', true, '模型適配'),
      b('bic', 'BIC', false, '模型適配'),
      b('modelTest', '整體模型 χ² 檢定', true, '模型適配'),
      { name: 'pseudoR2', type: 'multi', label: '擬 R²', default: ['r2mf', 'r2cs', 'r2n'], choices: [{ value: 'r2mf', label: 'McFadden' }, { value: 'r2cs', label: 'Cox & Snell' }, { value: 'r2n', label: 'Nagelkerke' }], group: '模型適配' },
      b('omni', '各自變數的概似比檢定', false, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      b('OR', '勝算比 Odds ratio', true, '係數'),
      b('ciOR', '勝算比的信賴區間', false, '係數', 'OR'),
    ],
    build(o) {
      return buildLogistic(this, o, 'logRegMulti');
    },
    explain: '依變數為三個以上無順序的類別時使用。每一組係數表示該類別相對於參照類別的對數勝算。',
  },
  {
    id: 'logRegOrd',
    menu: '相關與迴歸',
    title: '次序邏輯斯迴歸',
    titleEn: 'Ordinal Logistic Regression',
    fn: 'logRegOrd',
    phase: 2,
    slots: [{ name: 'dep', label: '依變數（有順序的類別）', multiple: false, accepts: ['ordinal', 'nominal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', '離差 Deviance', true, '模型適配'),
      b('aic', 'AIC', true, '模型適配'),
      b('bic', 'BIC', false, '模型適配'),
      b('modelTest', '整體模型 χ² 檢定', true, '模型適配'),
      { name: 'pseudoR2', type: 'multi', label: '擬 R²', default: ['r2mf', 'r2cs', 'r2n'], choices: [{ value: 'r2mf', label: 'McFadden' }, { value: 'r2cs', label: 'Cox & Snell' }, { value: 'r2n', label: 'Nagelkerke' }], group: '模型適配' },
      b('omni', '各自變數的概似比檢定', false, '係數'),
      b('thres', '門檻值 Thresholds', false, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      b('OR', '勝算比 Odds ratio', true, '係數'),
      b('ciOR', '勝算比的信賴區間', false, '係數', 'OR'),
    ],
    build(o) {
      return buildLogistic(this, o, 'logRegOrd');
    },
    explain: '依變數為有順序的類別（例如低、中、高）時使用。類別的順序依數值代碼由小到大。',
  },
  {
    id: 'mancova',
    menu: '變異數分析',
    title: '多變量變異數分析',
    titleEn: 'MANOVA / MANCOVA',
    fn: 'mancova',
    phase: 2,
    slots: [
      { name: 'deps', label: '依變數', multiple: true, ...NUM, min: 2 },
      { name: 'factors', label: '固定因子', multiple: true, ...FAC },
      { name: 'covs', label: '共變數', multiple: true, ...NUM, optional: true },
    ],
    options: [
      {
        name: 'multivar',
        type: 'multi',
        label: '多變量統計量',
        default: ['pillai', 'wilks', 'hotel', 'roy'],
        choices: [
          { value: 'pillai', label: "Pillai's Trace" },
          { value: 'wilks', label: "Wilks' Lambda" },
          { value: 'hotel', label: "Hotelling's Trace" },
          { value: 'roy', label: "Roy's Largest Root" },
        ],
        group: '檢定',
      },
      b('boxM', "Box's M 共變異數矩陣同質性檢定", false, '假設檢查'),
      b('shapiro', '多變量常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qqPlot', '多變量 Q-Q 圖', false, '假設檢查'),
    ],
    explain: '同時檢驗因子對多個依變數的影響。多變量檢定顯著後，再看各依變數的單變量檢定。',
  },
  {
    id: 'cfa',
    menu: '量表與因素',
    title: '驗證性因素分析',
    titleEn: 'Confirmatory Factor Analysis',
    fn: 'cfa',
    phase: 2,
    slots: [
      { name: 'f1', label: '因素 1 的題項', multiple: true, ...NUM, min: 2 },
      { name: 'f2', label: '因素 2 的題項', multiple: true, ...NUM, optional: true },
      { name: 'f3', label: '因素 3 的題項', multiple: true, ...NUM, optional: true },
      { name: 'f4', label: '因素 4 的題項', multiple: true, ...NUM, optional: true },
    ],
    options: [
      { name: 'label1', type: 'text', label: '因素 1 名稱', default: '因素 1', group: '因素名稱' },
      { name: 'label2', type: 'text', label: '因素 2 名稱', default: '因素 2', group: '因素名稱' },
      { name: 'label3', type: 'text', label: '因素 3 名稱', default: '因素 3', group: '因素名稱' },
      { name: 'label4', type: 'text', label: '因素 4 名稱', default: '因素 4', group: '因素名稱' },
      b('estTest', '估計值的顯著性檢定', true, '估計值'),
      b('stdEst', '標準化估計值', true, '估計值'),
      b('ci', '信賴區間', false, '估計值'),
      b('factCovEst', '因素間共變數', true, '估計值'),
      b('modelTest', '模型 χ² 檢定', true, '模型適配'),
      {
        name: 'fitMeasures',
        type: 'multi',
        label: '適配指標',
        default: ['cfi', 'tli', 'srmr', 'rmsea'],
        choices: [
          { value: 'cfi', label: 'CFI' },
          { value: 'tli', label: 'TLI' },
          { value: 'srmr', label: 'SRMR' },
          { value: 'rmsea', label: 'RMSEA' },
          { value: 'aic', label: 'AIC' },
          { value: 'bic', label: 'BIC' },
        ],
        group: '模型適配',
      },
      b('mi', '修正指標 Modification indices', false, '附加輸出'),
      b('corRes', '殘差相關矩陣', false, '附加輸出'),
    ],
    build(o) {
      const factors: { label: string; vars: string[] }[] = [];
      const roles: Record<string, Role> = {};
      for (const k of [1, 2, 3, 4]) {
        const vs = vars(o, `f${k}`);
        if (!vs.length) continue;
        if (vs.length < 2) return { kind: 'incomplete', message: `「因素 ${k} 的題項」至少需要 2 個變數` };
        vs.forEach((v) => (roles[v] = 'numeric'));
        factors.push({ label: String(o.opts[`label${k}`] ?? `因素 ${k}`).trim() || `因素 ${k}`, vars: vs });
      }
      if (!factors.length) return { kind: 'incomplete', message: '請指定「因素 1 的題項」' };
      const all = factors.flatMap((f) => f.vars);
      if (new Set(all).size !== all.length) return { kind: 'incomplete', message: '同一個題項不能同時屬於兩個因素' };
      const args: Record<string, unknown> = { factors, resCov: null };
      for (const od of this.options) if (!od.name.startsWith('label')) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'cfa', args, roles } };
    },
    explain: '檢驗題項是否符合事先設定的因素結構。一般以 CFI、TLI 大於 .90（或 .95）、RMSEA 小於 .08（或 .06）、SRMR 小於 .08 作為適配良好的參考標準。',
  },
  {
    id: 'propTest2',
    menu: '類別資料',
    title: '二項式檢定',
    titleEn: 'Binomial Test',
    fn: 'propTest2',
    phase: 2,
    slots: [{ name: 'vars', label: '變數（兩個類別）', multiple: true, ...FAC }],
    options: [
      { name: 'testValue', type: 'number', label: '檢定比例', default: 0.5, min: 0.01, max: 0.99, step: 0.05, group: '假設' },
      {
        name: 'hypothesis',
        type: 'choice',
        label: '對立假設',
        default: 'notequal',
        choices: [
          { value: 'notequal', label: '≠ 檢定比例（雙尾）' },
          { value: 'greater', label: '> 檢定比例' },
          { value: 'less', label: '< 檢定比例' },
        ],
        group: '假設',
      },
      b('ci', '信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
    ],
    explain: '檢定某個類別所占的比例是否等於指定的比例。表格會分別列出每個類別的檢定結果。',
  },
  {
    id: 'contTablesPaired',
    menu: '類別資料',
    title: 'McNemar 檢定',
    titleEn: 'McNemar Test (Paired Samples)',
    fn: 'contTablesPaired',
    phase: 2,
    slots: [
      { name: 'rows', label: '第一次測量（列）', multiple: false, ...FAC },
      { name: 'cols', label: '第二次測量（欄）', multiple: false, ...FAC },
    ],
    options: [
      b('chiSq', 'McNemar χ²', true, '檢定'),
      b('chiSqCorr', 'χ² 連續性校正', false, '檢定'),
      b('exact', '精確檢定（二項分配；SPSS 的 McNemar 檢定）', true, '檢定'),
      b('pcRow', '列百分比', false, '儲存格'),
      b('pcCol', '欄百分比', false, '儲存格'),
    ],
    build(o) {
      const built = defaultBuild(this, o, {}, ['exact']);
      if (built.kind === 'jmv' && o.opts.exact !== false) built.req.extra = [{ fn: 'mcnemar_exact', args: { rows: vars(o, 'rows')[0], cols: vars(o, 'cols')[0] } }];
      return built;
    },
    syntaxExtra: (o) =>
      o.opts.exact !== false ? `local({ t <- table(data[[${q(vars(o, 'rows')[0])}]], data[[${q(vars(o, 'cols')[0])}]]); binom.test(t[1, 2], t[1, 2] + t[2, 1]) })  # 精確檢定` : '',
    explain: '同一批受試者在兩個二分類變數上的比例是否改變，例如前測與後測的通過率。兩個變數必須有相同的類別。',
  },
  {
    id: 'logLinear',
    menu: '類別資料',
    title: '對數線性模型',
    titleEn: 'Log-Linear Regression',
    fn: 'logLinear',
    phase: 2,
    slots: [
      { name: 'factors', label: '因子', multiple: true, ...FAC, min: 2 },
      { name: 'counts', label: '次數變數（資料已彙總時）', multiple: false, ...NUM, optional: true },
    ],
    options: [
      b('interactions', '包含所有二因子交互作用', true, '模型'),
      b('dev', '離差 Deviance', true, '模型適配'),
      b('aic', 'AIC', true, '模型適配'),
      b('modelTest', '整體模型 χ² 檢定', true, '模型適配'),
      b('omni', '各項的概似比檢定', true, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      b('RR', '比率比 Rate ratio', false, '係數'),
    ],
    build(o) {
      const factors = vars(o, 'factors');
      const counts = vars(o, 'counts');
      const bad = need(factors.length >= 2, '「因子」至少需要 2 個變數');
      if (bad) return bad;
      const roles: Record<string, Role> = {};
      factors.forEach((f) => (roles[f] = 'factor'));
      counts.forEach((c) => (roles[c] = 'numeric'));
      const terms: string[][] = factors.map((f) => [f]);
      if (o.opts.interactions !== false) for (let i = 0; i < factors.length; i++) for (let j = i + 1; j < factors.length; j++) terms.push([factors[i], factors[j]]);
      const args: Record<string, unknown> = { factors, blocks: [terms], emmPlots: false };
      if (counts.length) args.counts = counts[0];
      for (const od of this.options) if (od.name !== 'interactions') args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'logLinear', args, roles } };
    },
    explain: '分析多個類別變數之間的關聯。交互作用項顯著表示這兩個變數有關聯。',
  },


  // ------------------------------------------- jmv 沒有的分析（runtime.R 自行實作）
  {
    id: 'stepReg',
    menu: '相關與迴歸',
    title: '線性迴歸（逐步選取）',
    titleEn: 'Stepwise Regression',
    fn: 'stepreg',
    pkg: 'pu',
    rName: 'stats::lm（逐步選取）',
    phase: 2,
    slots: [
      { name: 'dep', label: '依變數', multiple: false, ...NUM },
      { name: 'forced', label: '區塊 1：強迫進入的自變數（選填）', multiple: true, ...NUM, optional: true, hint: '這些變數先以「輸入法」進入模型，之後不會被移除（階層式的逐步迴歸）。' },
      { name: 'covs', label: '逐步選取的候選自變數（連續）', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: '逐步選取的候選自變數（類別）', multiple: true, ...FAC, optional: true, hint: '自動編成虛擬變數（以第一個類別為參照組），每個虛擬變數各自進出模型。' },
    ],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: '選取方法',
        default: 'stepwise',
        choices: [
          { value: 'stepwise', label: '逐步法 Stepwise' },
          { value: 'forward', label: '向前選取法 Forward' },
          { value: 'backward', label: '向後消去法 Backward' },
        ],
        group: '選取方法',
      },
      { name: 'pin', type: 'number', label: '進入的 F 機率 (PIN)', default: 0.05, min: 0.001, max: 0.99, step: 0.01, group: '選取方法', enabledIf: 'method!=backward' },
      { name: 'pout', type: 'number', label: '移除的 F 機率 (POUT)', default: 0.1, min: 0.001, max: 0.99, step: 0.01, group: '選取方法', enabledIf: 'method!=forward' },
      b('excluded', '各步驟未納入的變數', true, '統計量'),
      b('ci', '係數的信賴區間', false, '統計量'),
      ciWidth('統計量'),
      b('collin', '共線性診斷 VIF、允差', false, '統計量'),
    ],
    build(o) {
      const built = defaultBuild(this, o);
      if (built.kind !== 'jmv') return built;
      const pin = Number(o.opts.pin ?? 0.05), pout = Number(o.opts.pout ?? 0.1);
      const dep = vars(o, 'dep')[0];
      const forced = vars(o, 'forced'), cands = [...vars(o, 'covs').filter((v) => !forced.includes(v)), ...vars(o, 'factors')];
      if ([...forced, ...cands].includes(dep)) return { kind: 'incomplete', message: '依變數不能同時是自變數' };
      if (cands.length < 1) return { kind: 'incomplete', message: '請指定至少一個逐步選取的候選自變數' };
      if ((o.opts.method ?? 'stepwise') === 'stepwise' && pin > pout) return { kind: 'incomplete', message: '進入的機率 (PIN) 不可大於移除的機率 (POUT)' };
      return built;
    },
    syntax: (o) => {
      const m = String(o.opts.method ?? 'stepwise');
      const y = vars(o, 'dep')[0];
      const xs = [...vars(o, 'forced'), ...vars(o, 'covs'), ...vars(o, 'factors')];
      return [
        `# SPSS 的逐步選取以 F 的機率為準（PIN = ${o.opts.pin ?? 0.05}、POUT = ${o.opts.pout ?? 0.1}）；`,
        '# R 內建的 step() 以 AIC 為準，兩者選出的模型可能不同。以下用 add1／drop1 的 F 檢定逐步檢視：',
        `d <- na.omit(data[, ${rValue([y, ...xs])}])`,
        `full <- lm(${'`' + y + '`'} ~ ., data = d)`,
        `null <- lm(${'`' + y + '`'} ~ 1, data = d)`,
        m === 'backward' ? 'drop1(full, test = "F")   # 移除 p 值最大且 >= POUT 的變數，重複到沒有可移除的為止' : 'add1(null, scope = formula(full), test = "F")   # 加入 p 值最小且 <= PIN 的變數，重複到沒有可加入的為止',
      ].join('\n');
    },
    explain:
      '由程式依統計標準自動挑選自變數。逐步法每一步加入 p 值最小（且小於進入標準）的變數，再檢查已在模型中的變數是否該移除。「模型摘要」的每一列是一個步驟，R² 改變量表示該步驟新增的解釋力。逐步選取容易挑到偶然顯著的變數，結果宜以理論或另一批資料驗證。',
  },
  {
    id: 'discrim',
    menu: '分類',
    title: '區別分析',
    titleEn: 'Discriminant Analysis',
    fn: 'discrim',
    pkg: 'pu',
    rName: 'MASS::lda（典型區別函數）',
    phase: 2,
    slots: [
      { name: 'group', label: '分組變數', multiple: false, ...FAC },
      { name: 'vars', label: '自變數（區別變數）', multiple: true, ...NUM },
    ],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: '方法',
        default: 'enter',
        choices: [
          { value: 'enter', label: '一起輸入自變數' },
          { value: 'stepwise', label: "逐步法（Wilks' lambda）" },
        ],
        group: '方法',
      },
      { name: 'fin', type: 'number', label: '進入的 F 值', default: 3.84, min: 0.01, max: 100, step: 0.01, group: '方法', enabledIf: 'method=stepwise' },
      { name: 'fout', type: 'number', label: '移除的 F 值', default: 2.71, min: 0, max: 100, step: 0.01, group: '方法', enabledIf: 'method=stepwise' },
      b('means', '各組的平均數與標準差', true, '統計量'),
      b('univ', '各組平均數相等的檢定（單變量 ANOVA）', true, '統計量'),
      b('boxM', "Box's M 共變數矩陣相等性檢定", false, '統計量'),
      b('structure', '結構矩陣', true, '統計量'),
      b('unstd', '未標準化的函數係數', false, '統計量'),
      b('fisher', "Fisher's 線性區別（分類）函數係數", false, '統計量'),
      b('classify', '分類結果', true, '分類'),
      b('loo', '逐一剔除（交叉驗證）的分類結果', false, '分類', 'classify'),
      {
        name: 'prior',
        type: 'choice',
        label: '事前機率',
        default: 'equal',
        choices: [
          { value: 'equal', label: '所有組別相等' },
          { value: 'size', label: '依各組的人數計算' },
        ],
        group: '分類',
        enabledIf: 'classify',
      },
      b('plot', '區別函數分數圖', false, '圖表'),
    ],
    syntax: (o) =>
      [
        `d <- na.omit(data[, ${rValue([vars(o, 'group')[0], ...vars(o, 'vars')])}])`,
        `fit <- MASS::lda(factor(${'`' + vars(o, 'group')[0] + '`'}) ~ ., data = d${(o.opts.prior ?? 'equal') === 'equal' ? ', prior = rep(1 / nlevels(factor(d[[1]])), nlevels(factor(d[[1]])))' : ''})`,
        'fit$scaling                      # 未標準化的典型區別函數係數',
        'table(d[[1]], predict(fit)$class) # 分類結果',
      ].join('\n'),
    explain:
      '找出最能區分各組的變數線性組合（區別函數）。Wilks\' Λ 的卡方檢定顯著，表示區別函數能有效區分組別；標準化係數與結構矩陣的絕對值愈大，該變數對區分各組愈重要；「分類結果」是用區別函數把每個觀察值重新分組後的正確率；用同一批資料建立函數又拿來分類會高估正確率，「逐一剔除」的結果較接近用在新資料時的表現。',
  },
  {
    id: 'mixed',
    menu: '變異數分析',
    title: '線性混合模型',
    titleEn: 'Linear Mixed Model',
    fn: 'mixed',
    pkg: 'pu',
    rName: 'lmerTest::lmer',
    phase: 2,
    slots: [
      { name: 'dep', label: '依變數', multiple: false, ...NUM },
      { name: 'cluster', label: '集群（受試者／群組）變數', multiple: false, accepts: ALL, role: 'factor', hint: '例如學生編號（重複量數）或班級（多層次資料）；每一群有各自的隨機截距。' },
      { name: 'covs', label: '共變數（連續的固定效果）', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: '因子（類別的固定效果）', multiple: true, ...FAC, optional: true },
      { name: 'slopes', label: '隨機斜率（選填）', multiple: true, ...NUM, optional: true, hint: '放入的變數會同時當作共變數，並允許它的斜率隨集群而不同。' },
      { name: 'cluster2', label: '第二個隨機因子（選填）', multiple: false, accepts: ALL, role: 'factor', optional: true, hint: '另一個分群變數的隨機截距，例如學生同時巢套在班級與學校，或交叉於題目。' },
      { name: 'repeated', label: '重複量數的時間變數（選填）', multiple: false, accepts: ALL, role: 'factor', optional: true, hint: '搭配下方的「重複量數的共變數結構」；每位受試者在每個時間點只能有一筆資料。' },
    ],
    options: [
      {
        name: 'inter',
        type: 'choice',
        label: '固定效果的交互作用',
        default: 'none',
        choices: [
          { value: 'none', label: '只有主效果' },
          { value: 'factors', label: '因子之間的所有交互作用' },
          { value: 'all2', label: '所有二因子交互作用（含共變數）' },
        ],
        group: '模型',
      },
      {
        name: 'covtype',
        type: 'choice',
        label: '重複量數的共變數結構',
        default: 'none',
        choices: [
          { value: 'none', label: '不指定（隨機截距模型）' },
          { value: 'cs', label: '複合對稱 CS' },
          { value: 'ar1', label: '一階自我迴歸 AR(1)' },
          { value: 'un', label: '非結構化 UN' },
        ],
        group: '模型',
      },
      b('reml', '以限制最大概似法 (REML) 估計', true, '估計'),
      b('ci', '固定效果的信賴區間', false, '統計量'),
      ciWidth('統計量'),
      b('icc', '組內相關係數 ICC', true, '統計量'),
    ],
    build(o) {
      const dep = vars(o, 'dep'), cluster = vars(o, 'cluster');
      const slopes = vars(o, 'slopes');
      const covs = [...new Set([...vars(o, 'covs'), ...slopes])];
      const factors = vars(o, 'factors');
      const bad = need(dep.length === 1, '請指定「依變數」') ?? need(cluster.length === 1, '請指定「集群（受試者／群組）變數」');
      if (bad) return bad;
      if ([...covs, ...factors].includes(cluster[0])) return { kind: 'incomplete', message: '集群變數不能同時是固定效果' };
      const roles: Record<string, Role> = { [dep[0]]: 'numeric', [cluster[0]]: 'factor' };
      covs.forEach((v) => (roles[v] = 'numeric'));
      factors.forEach((v) => (roles[v] = 'factor'));
      const args: Record<string, unknown> = { dep: dep[0], cluster: cluster[0], reml: o.opts.reml ?? true, ci: o.opts.ci ?? false, ciWidth: o.opts.ciWidth ?? 95, icc: o.opts.icc ?? true, inter: o.opts.inter ?? 'none' };
      if (covs.length) args.covs = covs;
      if (factors.length) args.factors = factors;
      if (slopes.length) args.slopes = slopes;
      const c2 = vars(o, 'cluster2')[0], rep = vars(o, 'repeated')[0], covtype = String(o.opts.covtype ?? 'none');
      if (covtype !== 'none' && !rep) return { kind: 'incomplete', message: '指定共變數結構時，請放入「重複量數的時間變數」' };
      if (rep && covtype !== 'none') {
        if (rep === cluster[0]) return { kind: 'incomplete', message: '時間變數不能與集群變數相同' };
        if (!roles[rep]) roles[rep] = 'factor';
        args.repeated = rep;
        args.covtype = covtype;
      } else if (c2 && c2 !== cluster[0]) {
        if ([...covs, ...factors].includes(c2)) return { kind: 'incomplete', message: '隨機因子不能同時是固定效果' };
        roles[c2] = 'factor';
        args.cluster2 = c2;
      }
      return { kind: 'jmv', req: { fn: 'mixed', args, roles, pkg: 'pu' } };
    },
    syntax: (o) => {
      const slopes = vars(o, 'slopes');
      const bq = (v: string) => '`' + v + '`';
      const cs = [...new Set([...vars(o, 'covs'), ...slopes])].map(bq), fs = vars(o, 'factors').map(bq);
      const inter = String(o.opts.inter ?? 'none');
      const rhs =
        inter === 'all2' && cs.length + fs.length > 1
          ? `(${[...cs, ...fs].join(' + ')})^2`
          : [...cs, ...(inter === 'factors' && fs.length > 1 ? [fs.join(' * ')] : fs)].join(' + ') || '1';
      const cl = bq(vars(o, 'cluster')[0]);
      const y = bq(vars(o, 'dep')[0]);
      const rep = vars(o, 'repeated')[0], covtype = String(o.opts.covtype ?? 'none');
      const method = o.opts.reml === false ? 'ML' : 'REML';
      if (rep && covtype !== 'none') {
        const cor = covtype === 'cs' ? `nlme::corCompSymm(form = ~ 1 | ${cl})` : covtype === 'ar1' ? `nlme::corAR1(form = ~ as.integer(factor(${bq(rep)})) | ${cl})` : `nlme::corSymm(form = ~ as.integer(factor(${bq(rep)})) | ${cl})`;
        return [
          `m <- nlme::gls(${y} ~ ${rhs}, data = data, correlation = ${cor}${covtype === 'un' ? `, weights = nlme::varIdent(form = ~ 1 | ${bq(rep)})` : ''}, method = "${method}", na.action = na.omit)`,
          'summary(m); anova(m, type = "marginal")',
        ].join('\n');
      }
      const c2 = vars(o, 'cluster2')[0];
      return [
        `m <- lmerTest::lmer(${y} ~ ${rhs} + (1${slopes.map((v) => ' + ' + bq(v)).join('')} | ${cl})${c2 ? ` + (1 | ${bq(c2)})` : ''}, data = data, REML = ${method === 'REML' ? 'TRUE' : 'FALSE'})`,
        'summary(m); anova(m, type = 3)',
      ].join('\n');
    },
    explain:
      '資料有巢套結構（同一個人重複測量、學生巢套在班級）時，同一群的觀察值彼此不獨立，一般的迴歸會低估標準誤。混合模型為每一群加入隨機截距來處理這個問題。「固定效果」的解讀與迴歸相同；ICC 表示依變數的變異有多少比例來自群與群之間的差異。',
  },
  {
    id: 'survKM',
    menu: '存活分析',
    title: 'Kaplan-Meier 存活分析',
    titleEn: 'Kaplan-Meier',
    fn: 'km',
    pkg: 'pu',
    rName: 'survival::survfit',
    phase: 2,
    slots: [
      { name: 'time', label: '時間', multiple: false, ...NUM },
      { name: 'status', label: '狀態（事件是否發生）', multiple: false, accepts: ALL, numericOnly: true, role: 'numeric', hint: '數值變數；在下方指定代表「事件發生」的數值，其餘視為設限。' },
      { name: 'group', label: '因子（比較各組）', multiple: false, ...FAC, optional: true },
      { name: 'strata', label: '分層變數（選填）', multiple: false, ...FAC, optional: true, hint: '各組的比較會在每一層內進行，再合併各層的結果。' },
    ],
    options: [
      { name: 'event', type: 'number', label: '代表事件發生的數值', default: 1, step: 1, group: '事件' },
      {
        name: 'tests',
        type: 'multi',
        label: '各組存活分配的比較',
        default: ['logrank'],
        choices: [
          { value: 'logrank', label: 'Log Rank' },
          { value: 'breslow', label: 'Breslow' },
          { value: 'tarone', label: 'Tarone-Ware' },
        ],
        group: '比較因子',
      },
      b('pairwise', '成對比較各組', false, '比較因子'),
      b('table', '存活表', false, '統計量'),
      b('plot', '存活函數圖', true, '圖表'),
      b('ciPlot', '圖上顯示 95% 信賴區間', false, '圖表', 'plot'),
      b('censorMarks', '標示設限的觀察值', true, '圖表', 'plot'),
    ],
    syntax: (o) => {
      const g = vars(o, 'group')[0];
      const surv = `survival::Surv(${'`' + vars(o, 'time')[0] + '`'}, ${'`' + vars(o, 'status')[0] + '`'} == ${Number(o.opts.event ?? 1)})`;
      return [`fit <- survival::survfit(${surv} ~ ${g ? '`' + g + '`' : '1'}, data = data)`, 'summary(fit)$table; plot(fit)', ...(g ? [`survival::survdiff(${surv} ~ ${'`' + g + '`'}, data = data)   # Log Rank`] : [])].join('\n');
    },
    explain:
      '估計「到某個時間點還沒發生事件」的機率。還沒發生事件就結束觀察的個案稱為設限，Kaplan-Meier 法能把這些個案在觀察期間提供的資訊納入計算。存活時間的中位數是累積存活機率降到 50% 的時間；Log Rank 檢定顯著表示各組的存活曲線不同。',
  },
  {
    id: 'survCox',
    menu: '存活分析',
    title: 'Cox 迴歸',
    titleEn: 'Cox Regression',
    fn: 'cox',
    pkg: 'pu',
    rName: 'survival::coxph',
    phase: 2,
    slots: [
      { name: 'time', label: '時間', multiple: false, ...NUM },
      { name: 'status', label: '狀態（事件是否發生）', multiple: false, accepts: ALL, numericOnly: true, role: 'numeric' },
      { name: 'covs', label: '共變數（連續）', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: '共變數（類別）', multiple: true, ...FAC, optional: true },
      { name: 'strata', label: '分層變數（選填）', multiple: false, ...FAC, optional: true, hint: '每一層有各自的基準風險函數。' },
      { name: 'tvars', label: '與時間的交互作用 T_ × 共變數（選填）', multiple: true, ...NUM, optional: true, hint: '時間相依共變數：允許這個變數的效果隨時間改變；也用來檢查等比例風險假設。' },
    ],
    options: [
      { name: 'event', type: 'number', label: '代表事件發生的數值', default: 1, step: 1, group: '事件' },
      {
        name: 'method',
        type: 'choice',
        label: '方法',
        default: 'enter',
        choices: [
          { value: 'enter', label: '輸入法 Enter' },
          { value: 'forward', label: '向前逐步（概似比）Forward: LR' },
          { value: 'backward', label: '向後逐步（概似比）Backward: LR' },
        ],
        group: '方法',
      },
      { name: 'pin', type: 'number', label: '進入的機率', default: 0.05, min: 0.001, max: 0.99, step: 0.01, group: '方法', enabledIf: 'method=forward' },
      { name: 'pout', type: 'number', label: '移除的機率', default: 0.1, min: 0.001, max: 0.99, step: 0.01, group: '方法', enabledIf: 'method!=enter' },
      {
        name: 'ref',
        type: 'choice',
        label: '類別共變數的參照組',
        default: 'last',
        choices: [
          { value: 'last', label: '最後一個類別（SPSS 的預設）' },
          { value: 'first', label: '第一個類別' },
        ],
        group: '類別共變數',
      },
      b('ci', '風險比的信賴區間', true, '統計量'),
      ciWidth('統計量'),
      b('plot', '存活函數圖（共變數取平均數）', false, '圖表'),
    ],
    build(o) {
      const built = defaultBuild(this, o);
      if (built.kind !== 'jmv') return built;
      const st = vars(o, 'strata')[0];
      if (st && [...vars(o, 'covs'), ...vars(o, 'factors')].includes(st)) return { kind: 'incomplete', message: '分層變數不能同時是共變數' };
      return need(vars(o, 'covs').length + vars(o, 'factors').length + vars(o, 'tvars').length > 0, '請指定至少一個共變數') ?? built;
    },
    syntax: (o) =>
      `m <- survival::coxph(survival::Surv(${'`' + vars(o, 'time')[0] + '`'}, ${'`' + vars(o, 'status')[0] + '`'} == ${Number(o.opts.event ?? 1)}) ~ ${[...vars(o, 'covs'), ...vars(o, 'factors').map((v) => `factor(\`${v}\`)`)].map((v) => (v.startsWith('factor(') ? v : '`' + v + '`')).join(' + ')}, data = data, ties = "breslow")\nsummary(m)`,
    explain:
      '分析哪些變數會影響事件發生的快慢。風險比 Exp(B) 大於 1 表示該變數每增加一單位，任一時間點發生事件的風險愈高；小於 1 表示風險愈低。類別變數的每個組別都與參照組比較（預設為最後一個類別，與 SPSS 相同）。逐步法由程式依統計標準挑選共變數；T_ × 共變數的係數顯著，表示該變數的效果會隨時間改變（不符合等比例風險假設）。',
  },

  // ---------------------------------------------------------------- 集群分析
  {
    id: 'clusterKM',
    menu: '分類',
    title: 'K 平均數集群分析',
    titleEn: 'K-Means Cluster',
    fn: 'kmeans',
    pkg: 'pu',
    rName: 'stats::kmeans',
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, hint: '各變數的單位差異很大時，請勾選「先將變數標準化」。' }],
    options: [
      { name: 'k', type: 'number', label: '集群個數', default: 3, min: 2, max: 20, step: 1, group: '集群' },
      b('standardize', '先將變數標準化（Z 分數）', false, '集群'),
      {
        name: 'init',
        type: 'choice',
        label: '起始集群中心',
        default: 'spss',
        choices: [
          { value: 'spss', label: 'SPSS 的作法（依資料順序選取）' },
          { value: 'random', label: '多次隨機起始，取最佳解' },
        ],
        group: '集群',
      },
      { name: 'maxit', type: 'number', label: '最大迭代次數', default: 10, min: 1, max: 999, step: 1, group: '集群', enabledIf: 'init=spss' },
      b('initial', '起始集群中心', false, '統計量', 'init=spss'),
      b('history', '迭代歷程', false, '統計量', 'init=spss'),
      b('anova', 'ANOVA 摘要表', true, '統計量'),
      b('dist', '集群中心之間的距離', false, '統計量'),
      b('plot', '集群中心剖面圖', false, '圖表'),
    ],
    syntax: (o) => {
      const k = Number(o.opts.k ?? 3);
      const spss = (o.opts.init ?? 'spss') === 'spss';
      return [
        `x <- na.omit(data[, ${rValue(vars(o, 'vars'))}, drop = FALSE])`,
        ...(o.opts.standardize === true ? ['x <- scale(x)'] : []),
        ...(spss
          ? ['# 起始中心依 SPSS QUICK CLUSTER 的作法選取（本系統 runtime.R 的 pu_kmeans_spss），', '# 再以 Lloyd 演算法迭代；R 沒有內建相同的起始法，以下以隨機起始示意：']
          : []),
        'set.seed(20240101)',
        `km <- kmeans(x, centers = ${k}, nstart = 25, iter.max = 100)`,
        'km$centers; km$size',
      ].join('\n');
    },
    explain:
      '把觀察值分成指定個數的集群，使同一集群內的觀察值彼此相似。「最後集群中心」是每一群在各變數上的平均數，用來描述各群的特徵。ANOVA 表只用來看哪些變數最能區分各群，不能當作假設檢定。可按「儲存集群成員」把分群結果存成新變數，再做交叉表或變異數分析。起始集群中心預設採 SPSS 的作法，分群結果會受資料排列順序影響。',
  },
  {
    id: 'clusterH',
    menu: '分類',
    title: '階層集群分析',
    titleEn: 'Hierarchical Cluster',
    fn: 'hclust',
    pkg: 'pu',
    rName: 'stats::hclust',
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, hint: '觀察值上限 5,000 個；各變數的單位差異很大時，請勾選「先將變數標準化」。' }],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: '集群方法',
        default: 'average',
        choices: [
          { value: 'average', label: '組間連結（平均連結）' },
          { value: 'ward', label: 'Ward 法' },
          { value: 'single', label: '最近鄰法（單一連結）' },
          { value: 'complete', label: '最遠鄰法（完全連結）' },
          { value: 'centroid', label: '重心法' },
          { value: 'median', label: '中位數法' },
          { value: 'within', label: '組內連結（最多 500 個觀察值）' },
        ],
        group: '集群',
      },
      {
        name: 'measure',
        type: 'choice',
        label: '距離量數',
        default: 'seuclid',
        choices: [
          { value: 'seuclid', label: '歐氏距離平方' },
          { value: 'euclid', label: '歐氏距離' },
          { value: 'block', label: '城市街區（Manhattan）距離' },
          { value: 'chebychev', label: 'Chebychev 距離' },
          { value: 'minkowski', label: 'Minkowski 距離' },
          { value: 'pearson', label: 'Pearson 相關（相似性）' },
          { value: 'cosine', label: '餘弦（相似性）' },
        ],
        group: '集群',
      },
      { name: 'power', type: 'number', label: 'Minkowski 的次方', default: 3, min: 1, max: 10, step: 1, group: '集群', enabledIf: 'measure=minkowski' },
      { name: 'k', type: 'number', label: '集群個數', default: 3, min: 2, max: 20, step: 1, group: '集群' },
      b('standardize', '先將變數標準化（Z 分數）', false, '集群'),
      b('schedule', '群數凝聚過程', true, '統計量'),
      b('scheduleAll', '列出全部階段（最多 1,000 個）', false, '統計量', 'schedule'),
      b('membership', '集群成員表（最多 1,000 個觀察值）', false, '統計量'),
      b('means', '各集群的平均數', true, '統計量'),
      b('dendPlot', '樹狀圖', true, '圖表'),
    ],
    syntax: (o) => {
      const method = { average: 'average', ward: 'ward.D', single: 'single', complete: 'complete', centroid: 'centroid', median: 'median' }[String(o.opts.method ?? 'average')] ?? 'average';
      return [
        `x <- na.omit(data[, ${rValue(vars(o, 'vars'))}, drop = FALSE])`,
        ...(o.opts.standardize === true ? ['x <- scale(x)'] : []),
        `hc <- hclust(${{ seuclid: 'dist(x)^2', euclid: 'dist(x)', block: 'dist(x, method = "manhattan")', chebychev: 'dist(x, method = "maximum")' }[String(o.opts.measure ?? 'seuclid')] ?? 'dist(x)^2'}, method = "${method}")`,
        'plot(hc, hang = -1)',
        `table(cutree(hc, k = ${Number(o.opts.k ?? 3)}))`,
      ].join('\n');
    },
    explain:
      '從每個觀察值自成一群開始，逐步把最相似的兩群合併。「群數凝聚過程」的係數若在某一階段突然變大，表示該次合併把差異很大的群併在一起，可在那之前停止，據此決定集群個數；樹狀圖呈現相同的資訊。',
  },

  // -------------------------------------------------------------------- 圖表
  {
    id: 'chartBuilder',
    menu: '圖表',
    title: '圖表建立器',
    titleEn: 'Chart Builder',
    fn: null,
    phase: 2,
    slots: [
      { name: 'x', label: 'X 軸變數', multiple: false, accepts: ALL, role: 'auto', optional: true, hint: '長條圖、折線圖、圓餅圖放類別變數；散佈圖與直方圖放連續變數；盒鬚圖放分組變數（可不放）。' },
      { name: 'y', label: 'Y 軸變數', multiple: false, ...NUM, optional: true, hint: '長條圖與折線圖：要計算平均數等統計量的變數（顯示次數時不用放）。' },
      { name: 'group', label: '分組（圖例）', multiple: false, ...FAC, optional: true },
      { name: 'panel', label: '面板（分成多個小圖）', multiple: false, ...FAC, optional: true },
    ],
    options: [
      {
        name: 'type',
        type: 'choice',
        label: '圖表類型',
        default: 'barx',
        choices: [
          { value: 'barx', label: '長條圖' },
          { value: 'line', label: '折線圖' },
          { value: 'area', label: '面積圖' },
          { value: 'pie', label: '圓餅圖' },
          { value: 'scatter', label: '散佈圖' },
          { value: 'hist', label: '直方圖' },
          { value: 'box', label: '盒鬚圖' },
        ],
        group: '圖表類型',
      },
      {
        name: 'stat',
        type: 'choice',
        label: '統計量（長條圖、折線圖、面積圖）',
        default: 'count',
        choices: [
          { value: 'count', label: '次數' },
          { value: 'percent', label: '百分比' },
          { value: 'mean', label: 'Y 的平均數' },
          { value: 'median', label: 'Y 的中位數' },
          { value: 'sum', label: 'Y 的總和' },
        ],
        group: '選項',
      },
      {
        name: 'position',
        type: 'choice',
        label: '有分組時長條的排列',
        default: 'dodge',
        choices: [
          { value: 'dodge', label: '並排（集群長條圖）' },
          { value: 'stack', label: '堆疊' },
          { value: 'fill', label: '堆疊成 100%' },
        ],
        group: '選項',
        enabledIf: 'type=barx',
      },
      {
        name: 'error',
        type: 'choice',
        label: '平均數的誤差線',
        default: 'none',
        choices: [
          { value: 'none', label: '不顯示' },
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
        ],
        group: '選項',
        enabledIf: 'stat=mean',
      },
      b('regline', '散佈圖加上迴歸線', false, '選項', 'type=scatter'),
      b('density', '直方圖疊加密度曲線', false, '選項', 'type=hist'),
    ],
    build(o) {
      const type = String(o.opts.type ?? 'barx') as ChartSpec['kind'];
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0], panel = vars(o, 'panel')[0];
      const stat = String(o.opts.stat ?? 'count') as ChartSpec['stat'];
      const needsY = stat !== 'count' && stat !== 'percent';
      const base = { ...chartText(o), panel };
      if (type === 'barx' || type === 'line' || type === 'area') {
        const bad = need(!!x, '請指定「X 軸變數」（類別變數）') ?? need(!needsY || !!y, '請指定「Y 軸變數」，或把統計量改為次數或百分比');
        return bad ?? { kind: 'chart', spec: { ...base, kind: type, x, y: needsY ? y : undefined, group, stat, position: o.opts.position as ChartSpec['position'], error: o.opts.error as ChartSpec['error'] } };
      }
      if (type === 'pie') return need(!!x, '請指定「X 軸變數」（類別變數）') ?? { kind: 'chart', spec: { ...base, kind: 'pie', x } };
      if (type === 'scatter') {
        return need(!!x && !!y, '散佈圖需要「X 軸變數」與「Y 軸變數」') ?? { kind: 'chart', spec: { ...base, kind: 'scatter', x, y, group, regline: o.opts.regline === true } };
      }
      if (type === 'hist') return need(!!x, '請指定「X 軸變數」（連續變數）') ?? { kind: 'chart', spec: { ...base, kind: 'hist', x, group, density: o.opts.density === true } };
      return need(!!y, '盒鬚圖需要「Y 軸變數」') ?? { kind: 'chart', spec: { ...base, kind: 'box', y, group: x } };
    },
    explain: '在圖庫選圖表類型，再把左側的變數拖曳到畫布上的 X 軸、Y 軸、分組與面板（也可以先選取變數再按放置區的 ➜）。分組預設以不同的灰階、線型或符號區分，印成黑白仍可辨識；要彩色、調整字級或座標軸刻度，請到下方的「外觀」。面板會依類別分成多個小圖。',
  },
  {
    id: 'chartHist',
    menu: '圖表',
    title: '直方圖',
    titleEn: 'Histogram',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: '變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數（上下排列比較）', multiple: false, ...FAC, optional: true },
    ],
    options: [b('density', '疊加密度曲線', false, '選項'), b('normal', '疊加常態曲線', false, '選項', 'density')],
  },
  {
    id: 'chartBar',
    menu: '圖表',
    title: '長條圖',
    titleEn: 'Bar Chart',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: '類別變數', multiple: false, ...FAC },
      { name: 'group', label: '集群（分組）變數', multiple: false, ...FAC, optional: true, hint: '放入後成為集群長條圖或堆疊長條圖。' },
      { name: 'y', label: '摘要變數', multiple: false, ...NUM, optional: true, hint: '長條高度代表這個變數的平均數、中位數或總和；不放則代表次數。' },
    ],
    options: [
      b('percent', '以百分比顯示', false, '選項'),
      {
        name: 'stat',
        type: 'choice',
        label: '摘要變數的統計量',
        default: 'mean',
        choices: [
          { value: 'mean', label: '平均數' },
          { value: 'median', label: '中位數' },
          { value: 'sum', label: '總和' },
        ],
        group: '選項',
      },
      {
        name: 'position',
        type: 'choice',
        label: '有集群變數時的排列',
        default: 'dodge',
        choices: [
          { value: 'dodge', label: '並排（集群長條圖）' },
          { value: 'stack', label: '堆疊' },
          { value: 'fill', label: '堆疊成 100%' },
        ],
        group: '選項',
      },
      {
        name: 'error',
        type: 'choice',
        label: '平均數的誤差線',
        default: 'none',
        choices: [
          { value: 'none', label: '不顯示' },
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
        ],
        group: '選項',
      },
    ],
    build(o) {
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0];
      if (!x) return { kind: 'incomplete', message: '請指定「類別變數」' };
      // 沒有集群或摘要變數時維持原本的簡單長條圖
      if (!y && !group) return { kind: 'chart', spec: { ...chartText(o), kind: 'bar', x, percent: o.opts.percent === true } };
      const stat = (y ? String(o.opts.stat ?? 'mean') : o.opts.percent === true ? 'percent' : 'count') as ChartSpec['stat'];
      return { kind: 'chart', spec: { ...chartText(o), kind: 'barx', x, y, group, stat, position: (o.opts.position as ChartSpec['position']) ?? 'dodge', error: (o.opts.error as ChartSpec['error']) ?? 'none' } };
    },
  },
  {
    id: 'chartLine',
    menu: '圖表',
    title: '折線圖',
    titleEn: 'Line Chart',
    fn: null,
    phase: 2,
    slots: [
      { name: 'x', label: '類別軸變數', multiple: false, ...FAC },
      { name: 'y', label: '摘要變數', multiple: false, ...NUM, optional: true, hint: '不放則畫出各類別的次數。' },
      { name: 'group', label: '分組變數（多條線）', multiple: false, ...FAC, optional: true },
    ],
    options: [
      {
        name: 'stat',
        type: 'choice',
        label: '摘要變數的統計量',
        default: 'mean',
        choices: [
          { value: 'mean', label: '平均數' },
          { value: 'median', label: '中位數' },
          { value: 'sum', label: '總和' },
        ],
        group: '選項',
      },
      b('percent', '沒有摘要變數時以百分比顯示', false, '選項'),
      {
        name: 'error',
        type: 'choice',
        label: '平均數的誤差線',
        default: 'none',
        choices: [
          { value: 'none', label: '不顯示' },
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
        ],
        group: '選項',
      },
    ],
    build(o) {
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0];
      if (!x) return { kind: 'incomplete', message: '請指定「類別軸變數」' };
      const stat = (y ? String(o.opts.stat ?? 'mean') : o.opts.percent === true ? 'percent' : 'count') as ChartSpec['stat'];
      return { kind: 'chart', spec: { ...chartText(o), kind: 'line', x, y, group, stat, error: (o.opts.error as ChartSpec['error']) ?? 'none' } };
    },
  },
  {
    id: 'chartPie',
    menu: '圖表',
    title: '圓餅圖',
    titleEn: 'Pie Chart',
    fn: null,
    phase: 2,
    slots: [{ name: 'x', label: '類別變數', multiple: false, ...FAC }],
    options: [],
    build(o) {
      const x = vars(o, 'x')[0];
      return x ? { kind: 'chart', spec: { ...chartText(o), kind: 'pie', x } } : { kind: 'incomplete', message: '請指定「類別變數」' };
    },
  },
  {
    id: 'chartBox',
    menu: '圖表',
    title: '盒鬚圖',
    titleEn: 'Box Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'y', label: '變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數', multiple: false, ...FAC, optional: true },
    ],
    options: [],
  },
  {
    id: 'chartScatter',
    menu: '圖表',
    title: '散佈圖',
    titleEn: 'Scatter Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: 'X 軸變數', multiple: false, ...NUM },
      { name: 'y', label: 'Y 軸變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數（不同符號）', multiple: false, ...FAC, optional: true },
    ],
    options: [b('regline', '加上迴歸線（有分組時每組各一條）', false, '選項')],
  },
  {
    id: 'chartScatMat',
    menu: '圖表',
    title: '散佈圖矩陣',
    titleEn: 'Scatterplot Matrix',
    fn: null,
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, min: 2 }],
    options: [],
    build(o) {
      const vs = vars(o, 'vars');
      if (vs.length < 2) return { kind: 'incomplete', message: '「變數」至少需要 2 個變數' };
      if (vs.length > 8) return { kind: 'incomplete', message: '散佈圖矩陣最多放 8 個變數' };
      return { kind: 'chart', spec: { kind: 'scatmat', vars: vs, title: chartText(o).title } };
    },
  },
  {
    id: 'chartMeans',
    menu: '圖表',
    title: '平均數圖',
    titleEn: 'Means Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'y', label: '依變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數', multiple: false, ...FAC },
    ],
    options: [
      {
        name: 'error',
        type: 'choice',
        label: '誤差線',
        default: 'ci',
        choices: [
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
          { value: 'none', label: '不顯示' },
        ],
        group: '選項',
      },
    ],
  },
  {
    id: 'chartQQ',
    menu: '圖表',
    title: 'Q-Q 圖',
    titleEn: 'Q-Q Plot',
    fn: null,
    phase: 2,
    slots: [{ name: 'x', label: '變數', multiple: false, ...NUM }],
    options: [],
  },
];

const CHART_KIND: Record<string, ChartSpec['kind']> = {
  chartHist: 'hist',
  chartBar: 'bar',
  chartBox: 'box',
  chartScatter: 'scatter',
  chartMeans: 'means',
  chartQQ: 'qq',
};

const CHART_TEXT: OptionDef[] = [
  { name: 'title', type: 'text', label: '圖表標題', default: '', group: '標題與座標軸', placeholder: '（無）' },
  { name: 'xlab', type: 'text', label: 'X 軸標籤', default: '', group: '標題與座標軸', placeholder: '（自動）' },
  { name: 'ylab', type: 'text', label: 'Y 軸標籤', default: '', group: '標題與座標軸', placeholder: '（自動）' },
];

function chartText(o: AnalysisOptions): Pick<ChartSpec, 'title' | 'xlab' | 'ylab'> {
  const txt = (k: string) => {
    const t = String(o.opts[k] ?? '').trim();
    return t || undefined;
  };
  return { title: txt('title'), xlab: txt('xlab'), ylab: txt('ylab') };
}

/** 圖表編輯器：每一種圖表共用的外觀設定 */
const CHART_STYLE: OptionDef[] = [
  {
    name: 'palette',
    type: 'choice',
    label: '配色',
    default: 'grey',
    choices: [
      { value: 'grey', label: '灰階（印成黑白仍可辨識）' },
      { value: 'color', label: '彩色' },
    ],
    group: '外觀（圖表編輯器）',
  },
  {
    name: 'color',
    type: 'choice',
    label: '長條／盒子的顏色（沒有分組時）',
    default: '',
    choices: [
      { value: '', label: '依配色' },
      { value: '#4477AA', label: '藍' },
      { value: '#228833', label: '綠' },
      { value: '#EE6677', label: '紅' },
      { value: '#CCBB44', label: '黃' },
      { value: '#AA3377', label: '紫' },
      { value: '#66CCEE', label: '淺藍' },
      { value: '#FFFFFF', label: '白（只有外框）' },
      { value: '#555555', label: '深灰' },
    ],
    group: '外觀（圖表編輯器）',
  },
  { name: 'fontSize', type: 'number', label: '字級 (pt)', default: 13, min: 7, max: 28, step: 1, group: '外觀（圖表編輯器）' },
  {
    name: 'font',
    type: 'choice',
    label: '字型',
    default: 'sans',
    choices: [
      { value: 'sans', label: '黑體（無襯線）' },
      { value: 'serif', label: '明體（襯線）' },
    ],
    group: '外觀（圖表編輯器）',
  },
  {
    name: 'legend',
    type: 'choice',
    label: '圖例位置',
    default: '',
    choices: [
      { value: '', label: '自動' },
      { value: 'bottom', label: '下方' },
      { value: 'right', label: '右側' },
      { value: 'top', label: '上方' },
      { value: 'none', label: '不顯示' },
    ],
    group: '外觀（圖表編輯器）',
  },
  b('grid', '顯示格線', false, '外觀（圖表編輯器）'),
  b('labels', '在長條上標示數值', false, '外觀（圖表編輯器）'),
  b('flip', '橫向（長條圖、盒鬚圖）', false, '外觀（圖表編輯器）'),
  { name: 'ymin', type: 'text', label: 'Y 軸最小值', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'ymax', type: 'text', label: 'Y 軸最大值', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'ystep', type: 'text', label: 'Y 軸刻度間距', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'xmin', type: 'text', label: 'X 軸最小值（直方圖、散佈圖）', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'xmax', type: 'text', label: 'X 軸最大值（直方圖、散佈圖）', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'xstep', type: 'text', label: 'X 軸刻度間距（直方圖、散佈圖）', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'width', type: 'number', label: '圖寬 (px)', default: 480, min: 240, max: 1200, step: 20, group: '座標軸刻度' },
  { name: 'height', type: 'number', label: '圖高 (px)', default: 360, min: 180, max: 1200, step: 20, group: '座標軸刻度' },
];

/** 把外觀選項整理成 ChartSpec.style；全部維持預設時回傳 undefined（R 端沿用原本的樣式） */
export function chartStyle(o: AnalysisOptions): ChartStyle | undefined {
  const st: ChartStyle = {};
  const numText = (k: 'ymin' | 'ymax' | 'ystep' | 'xmin' | 'xmax' | 'xstep') => {
    const t = String(o.opts[k] ?? '').trim();
    if (t !== '' && Number.isFinite(Number(t))) st[k] = Number(t);
  };
  if (o.opts.palette === 'color') st.palette = 'color';
  if (typeof o.opts.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.opts.color)) st.color = o.opts.color;
  if (typeof o.opts.fontSize === 'number' && o.opts.fontSize !== 13) st.fontSize = o.opts.fontSize;
  if (o.opts.font === 'serif') st.font = 'serif';
  if (typeof o.opts.legend === 'string' && o.opts.legend) st.legend = o.opts.legend as ChartStyle['legend'];
  if (o.opts.grid === true) st.grid = true;
  if (o.opts.labels === true) st.labels = true;
  if (o.opts.flip === true) st.flip = true;
  (['ymin', 'ymax', 'ystep', 'xmin', 'xmax', 'xstep'] as const).forEach(numText);
  return Object.keys(st).length ? st : undefined;
}

for (const def of ANALYSES) {
  if (def.fn !== null) continue;
  def.options = [...def.options, ...CHART_TEXT, ...(def.id === 'chartScatMat' ? [] : CHART_STYLE)];
  if (def.build) {
    // 已有自訂組裝的圖表：補上外觀與尺寸
    const inner = def.build;
    def.build = function (o, ctx) {
      const built = inner.call(def, o, ctx);
      if (built.kind === 'chart' && def.id !== 'chartScatMat') {
        const st = chartStyle(o);
        if (st) built.spec.style = st;
        if (typeof o.opts.width === 'number' && o.opts.width !== 480) built.spec.width = o.opts.width;
        if (typeof o.opts.height === 'number' && o.opts.height !== 360) built.spec.height = o.opts.height;
      }
      return built;
    };
    continue;
  }
  def.build = function (o) {
    for (const s of def.slots) {
      if (!s.optional && vars(o, s.name).length === 0) return { kind: 'incomplete', message: `請指定「${s.label}」` };
    }
    const one = (k: string) => vars(o, k)[0];
    return {
      kind: 'chart',
      spec: {
        ...chartText(o),
        kind: CHART_KIND[def.id],
        x: one('x'),
        y: one('y'),
        group: one('group'),
        density: o.opts.density === true,
        normal: o.opts.normal === true,
        regline: o.opts.regline === true,
        percent: o.opts.percent === true,
        error: (o.opts.error as 'ci' | 'se' | 'none') ?? 'ci',
        style: chartStyle(o),
        ...(typeof o.opts.width === 'number' && o.opts.width !== 480 ? { width: o.opts.width } : {}),
        ...(typeof o.opts.height === 'number' && o.opts.height !== 360 ? { height: o.opts.height } : {}),
      },
    };
  };
}

export const ANALYSIS_BY_ID: Record<string, AnalysisDef> = Object.fromEntries(ANALYSES.map((d) => [d.id, d]));

/**
 * 選單採 SPSS「分析」選單的階層與繁體中文用語，讓既有 SPSS 教材的操作路徑可以沿用。
 * [分組, 選單名稱]
 */
const SPSS_MENU: Record<string, [string, string]> = {
  frequencies: ['敘述統計', '次數分配表'],
  descriptives: ['敘述統計', '描述性統計量'],
  contTables: ['敘述統計', '交叉表（卡方獨立性檢定）'],
  ttestOneS: ['比較平均數法', '單一樣本 T 檢定'],
  ttestIS: ['比較平均數法', '獨立樣本 T 檢定'],
  ttestPS: ['比較平均數法', '成對樣本 T 檢定'],
  anovaOneW: ['比較平均數法', '單因子變異數分析'],
  anova: ['一般線性模型', '單變量'],
  mancova: ['一般線性模型', '多變量'],
  anovaRM: ['一般線性模型', '重複量數'],
  corrMatrix: ['相關', '雙變數'],
  corrPart: ['相關', '偏相關'],
  linReg: ['迴歸', '線性'],
  stepReg: ['迴歸', '線性（逐步選取）'],
  mixed: ['混合模型', '線性'],
  discrim: ['分類', '區別'],
  survKM: ['存活分析', 'Kaplan-Meier'],
  survCox: ['存活分析', 'Cox 迴歸'],
  logRegBin: ['迴歸', '二元 Logistic'],
  logRegMulti: ['迴歸', '多項式 Logistic'],
  logRegOrd: ['迴歸', '次序的'],
  logLinear: ['對數線性', '一般化'],
  clusterKM: ['分類', 'K 平均數集群'],
  clusterH: ['分類', '階層集群分析'],
  efa: ['維度縮減', '因子（探索性因素分析）'],
  pca: ['維度縮減', '因子（主成分分析）'],
  reliability: ['尺度', '信度分析'],
  cfa: ['尺度', '驗證性因素分析'],
  propTestN: ['無母數檢定', '卡方（適合度檢定）'],
  propTest2: ['無母數檢定', '二項式'],
  anovaNP: ['無母數檢定', 'K 個獨立樣本（Kruskal-Wallis）'],
  anovaRMNP: ['無母數檢定', 'K 個相關樣本（Friedman）'],
  contTablesPaired: ['無母數檢定', '2 個相關樣本（McNemar）'],
};
for (const def of ANALYSES) {
  const m = SPSS_MENU[def.id];
  if (m) [def.menu, def.menuLabel] = m;
  else if (def.fn === null) def.menu = '統計圖';
}

/** 「分析」選單下的分組順序 */
export const ANALYZE_GROUPS = ['敘述統計', '比較平均數法', '一般線性模型', '混合模型', '相關', '迴歸', '對數線性', '分類', '維度縮減', '尺度', '無母數檢定', '存活分析'];
export const CHART_MENU = '統計圖';

export function defaultOptions(def: AnalysisDef): AnalysisOptions {
  const slots: AnalysisOptions['slots'] = {};
  for (const s of def.slots) slots[s.name] = [];
  const opts: AnalysisOptions['opts'] = {};
  for (const od of def.options) opts[od.name] = od.default as never;
  return { slots, opts };
}

export function build(def: AnalysisDef, o: AnalysisOptions): Built {
  const ctx = { varNames: new Set<string>() };
  return def.build ? def.build(o, ctx) : defaultBuild(def, o);
}

/** 檢查「enabledIf」條件：'opt'、'opt=value'、'opt!=value' */
export function optionEnabled(od: OptionDef, opts: AnalysisOptions['opts']): boolean {
  if (!od.enabledIf) return true;
  const m = od.enabledIf.match(/^(\w+)(!=|=)?(.*)$/);
  if (!m) return true;
  const cur = opts[m[1]];
  if (!m[2]) return cur === true;
  return m[2] === '=' ? String(cur) === m[3] : String(cur) !== m[3];
}

function rValue(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) {
    if (v.every((e) => typeof e === 'string' || typeof e === 'number' || typeof e === 'boolean')) {
      return v.length === 1 ? rValue(v[0]) : `c(${v.map(rValue).join(', ')})`;
    }
    return `list(${v.map((e) => (Array.isArray(e) && e.length === 1 ? `c(${rValue(e[0])})` : rValue(e))).join(', ')})`;
  }
  if (typeof v === 'object') {
    return `list(${Object.entries(v as Record<string, unknown>)
      .map(([k, e]) => `${k} = ${rValue(e)}`)
      .join(', ')})`;
  }
  return 'NULL';
}

/** 產生可貼到 RStudio 執行的 R 語法 */
export function rSyntax(def: AnalysisDef, o: AnalysisOptions): string | null {
  const built = build(def, o);
  if (built.kind !== 'jmv') return null;
  if (def.syntax) return def.syntax(o);
  const lines = Object.entries(built.req.args).map(([k, v]) => `    ${k} = ${rValue(v)}`);
  const extra = def.syntaxExtra?.(o);
  return `jmv::${built.req.fn}(\n    data = data,\n${lines.join(',\n')})${extra ? '\n' + extra : ''}`;
}
