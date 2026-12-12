// 變異數分析的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { FAC, NUM, b, defaultBuild, need, q, vars } from './common';
import { tx } from '../../i18n';

export const ANOVA: AnalysisDef[] = [
  // -------------------------------------------------------------- 變異數分析
  {
    id: 'anovaOneW',
    menu: 'ANOVA',
    title: 'One-Way ANOVA',
    titleEn: 'One-Way ANOVA',
    fn: 'anovaOneW',
    phase: 1,
    slots: [
      { name: 'deps', label: 'Dependent variable', multiple: true, ...NUM },
      { name: 'group', label: 'Grouping variable (factor)', multiple: false, ...FAC },
    ],
    options: [
      b('fishers', 'Fisher\'s F (equal variances assumed)', true, 'Tests'),
      b('welchs', 'Welch\'s F (equal variances not assumed)', true, 'Tests'),
      b('desc', 'Group descriptives', true, 'Additional statistics'),
      b('descPlot', 'Means plot', false, 'Additional statistics'),
      b('eqv', 'Homogeneity of variance test (Levene)', true, 'Assumption checks'),
      b('norm', 'Normality test (Shapiro-Wilk)', false, 'Assumption checks'),
      b('qq', 'Q-Q plot', false, 'Assumption checks'),
      {
        name: 'phMethod',
        type: 'choice',
        label: 'Post hoc tests',
        default: 'none',
        choices: [
          { value: 'none', label: 'None' },
          { value: 'tukey', label: 'Tukey (equal variances)' },
          { value: 'gamesHowell', label: 'Games-Howell (unequal variances)' },
        ],
        group: 'Post hoc tests',
      },
      b('phMeanDif', 'Mean difference', true, 'Post hoc tests', 'phMethod!=none'),
      b('phSig', 'Significance (p value)', true, 'Post hoc tests', 'phMethod!=none'),
      b('phTest', 'Test statistic and degrees of freedom', false, 'Post hoc tests', 'phMethod!=none'),
      b('phFlag', 'Flag significant comparisons', false, 'Post hoc tests', 'phMethod!=none'),
      {
        name: 'phExtra',
        type: 'multi',
        label: 'Other post hoc tests (equal variances assumed)',
        default: [],
        choices: [
          { value: 'lsd', label: 'LSD (no correction)' },
          { value: 'bonferroni', label: 'Bonferroni' },
          { value: 'sidak', label: 'Sidak' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'snk', label: 'S-N-K (homogeneous subsets)' },
          { value: 'duncan', label: 'Duncan (homogeneous subsets)' },
          { value: 'dunnett', label: 'Dunnett (each group vs. control group)' },
        ],
        group: 'Post hoc tests',
      },
      {
        name: 'dunnettRef',
        type: 'choice',
        label: 'Control group for Dunnett',
        default: 'last',
        choices: [
          { value: 'last', label: 'Last group' },
          { value: 'first', label: 'First group' },
        ],
        group: 'Post hoc tests',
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
              ? tx('# {0} homogeneous subsets: R has no built-in function; this system computes them with ptukey() following the SPSS definition (harmonic mean sample size)', m === 'snk' ? 'S-N-K' : 'Duncan')
              : m === 'dunnett'
                ? tx('local({ d <- data.frame(y = data[[{0}]], g = factor(data[[{1}]])); summary(multcomp::glht(aov(y ~ g, d), linfct = multcomp::mcp(g = "Dunnett"))) })  # Dunnett (multcomp uses the first group as the control group)', q(y), q(g))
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
      'Compares the means of three or more groups. A significant F test (p < .05) only shows that at least one group differs; use post hoc tests to find which groups differ. LSD does not correct for multiple comparisons and is the most likely to be significant; Bonferroni and Scheffé are more conservative. S-N-K and Duncan are presented as “homogeneous subsets”: groups listed in the same column do not differ significantly from each other. Dunnett only compares each group with the control group.',
  },
  {
    id: 'anova',
    menu: 'ANOVA',
    title: 'Factorial ANOVA / ANCOVA',
    titleEn: 'ANOVA / ANCOVA',
    fn: 'ANOVA',
    phase: 2,
    slots: [
      { name: 'dep', label: 'Dependent variable', multiple: false, ...NUM },
      { name: 'factors', label: 'Fixed factors', multiple: true, ...FAC },
      { name: 'covs', label: 'Covariates (adding any makes it an ANCOVA)', multiple: true, ...NUM, optional: true },
    ],
    options: [
      b('interactions', 'Include interactions between factors', true, 'Model'),
      {
        name: 'ss',
        type: 'choice',
        label: 'Sum of squares type',
        default: '3',
        choices: [
          { value: '1', label: 'Type I' },
          { value: '2', label: 'Type II' },
          { value: '3', label: 'Type III (same as the SPSS default)' },
        ],
        group: 'Model',
      },
      b('modelTest', 'Overall model test', false, 'Model'),
      {
        name: 'effectSize',
        type: 'multi',
        label: 'Effect size',
        default: ['partEta'],
        choices: [
          { value: 'eta', label: 'η²' },
          { value: 'partEta', label: 'Partial η²' },
          { value: 'omega', label: 'ω²' },
        ],
        group: 'Effect size',
      },
      b('homo', 'Homogeneity of variance test (Levene)', false, 'Assumption checks'),
      b('norm', 'Normality test of residuals', false, 'Assumption checks'),
      b('qq', 'Q-Q plot of residuals', false, 'Assumption checks'),
      b('postHoc', 'Post hoc tests for each factor', false, 'Post hoc tests'),
      {
        name: 'postHocCorr',
        type: 'multi',
        label: 'Correction method',
        default: ['tukey'],
        choices: [
          { value: 'none', label: 'No correction' },
          { value: 'tukey', label: 'Tukey' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'bonf', label: 'Bonferroni' },
          { value: 'holm', label: 'Holm' },
        ],
        group: 'Post hoc tests',
        enabledIf: 'postHoc',
      },
      b('emm', 'Estimated marginal means', false, 'Estimated marginal means'),
      b('emmInteraction', 'Include marginal means for factor combinations (interactions)', false, 'Estimated marginal means', 'emm'),
      b('emmPlots', 'Marginal means plots', true, 'Estimated marginal means', 'emm'),
      b('emmTables', 'Marginal means tables', true, 'Estimated marginal means', 'emm'),
    ],
    build(o) {
      const dep = vars(o, 'dep');
      const factors = vars(o, 'factors');
      const covs = vars(o, 'covs');
      const bad = need(dep.length === 1, tx('Specify the “Dependent variable”')) ?? need(factors.length >= 1, tx('Specify at least one “Fixed factor”'));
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
      'Tests the main effects and interactions of several factors at once. When an interaction is significant, interpret the main effects with caution and examine the simple main effects. Adding covariates makes it an analysis of covariance (ANCOVA).',
  },
  {
    id: 'anovaRM',
    menu: 'ANOVA',
    title: 'Repeated Measures ANOVA',
    titleEn: 'Repeated Measures ANOVA',
    fn: 'anovaRM',
    phase: 2,
    slots: [
      { name: 'rmVars', label: 'Repeated measures (add in order of measurement)', multiple: true, ...NUM, min: 2 },
      { name: 'bs', label: 'Between-subjects factors', multiple: true, ...FAC, optional: true },
    ],
    options: [
      { name: 'rmLabel', type: 'text', label: 'Within-subjects factor name', default: 'Measurement', group: 'Model' },
      {
        name: 'effectSize',
        type: 'multi',
        label: 'Effect size',
        default: ['partEta'],
        choices: [
          { value: 'eta', label: 'η²' },
          { value: 'partEta', label: 'Partial η²' },
          { value: 'ges', label: 'Generalized η²' },
          { value: 'omega', label: 'ω²' },
        ],
        group: 'Effect size',
      },
      b('spherTests', 'Mauchly\'s test of sphericity', true, 'Assumption checks'),
      {
        name: 'spherCorr',
        type: 'multi',
        label: 'Sphericity corrections',
        default: ['none', 'GG', 'HF'],
        choices: [
          { value: 'none', label: 'No correction' },
          { value: 'GG', label: 'Greenhouse-Geisser' },
          { value: 'HF', label: 'Huynh-Feldt' },
        ],
        group: 'Assumption checks',
      },
      b('leveneTest', 'Homogeneity of variance test (Levene)', false, 'Assumption checks'),
      b('postHoc', 'Post hoc tests for the within-subjects factor', false, 'Post hoc tests'),
      {
        name: 'postHocCorr',
        type: 'multi',
        label: 'Correction method',
        default: ['bonf'],
        choices: [
          { value: 'none', label: 'No correction' },
          { value: 'tukey', label: 'Tukey' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'bonf', label: 'Bonferroni' },
          { value: 'holm', label: 'Holm' },
        ],
        group: 'Post hoc tests',
        enabledIf: 'postHoc',
      },
      b('emm', 'Estimated marginal means', false, 'Estimated marginal means'),
      b('emmPlots', 'Marginal means plots', true, 'Estimated marginal means', 'emm'),
      b('emmTables', 'Marginal means tables', true, 'Estimated marginal means', 'emm'),
      b('groupSumm', 'Sample size summary', false, 'Additional statistics'),
    ],
    build(o) {
      const rmVars = vars(o, 'rmVars');
      const bs = vars(o, 'bs');
      const bad = need(rmVars.length >= 2, tx('“Repeated measures” requires at least 2 variables'));
      if (bad) return bad;
      const g = <T,>(k: string, d: T): T => (o.opts[k] as T) ?? d;
      const label = String(g('rmLabel', tx('Measurement'))).trim() || tx('Measurement');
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
      'Compares the means of three or more measurements of the same subjects. A significant Mauchly test (p < .05) indicates that the sphericity assumption is violated; use the Greenhouse-Geisser or Huynh-Feldt corrected results instead.',
  },
];
