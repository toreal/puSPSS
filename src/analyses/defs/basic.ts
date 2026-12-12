// 描述統計與 t 檢定的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { FAC, HYP_IS, HYP_PS, NUM, b, ciWidth, defaultBuild } from './common';
import { tx } from '../../i18n';

export const BASIC: AnalysisDef[] = [
  // ---------------------------------------------------------------- 描述統計
  {
    id: 'descriptives',
    menu: 'Descriptive statistics',
    title: 'Descriptives',
    titleEn: 'Descriptives',
    fn: 'descriptives',
    phase: 1,
    slots: [
      { name: 'vars', label: 'Variables', multiple: true, accepts: ['continuous', 'ordinal', 'nominal'], role: 'auto' },
      { name: 'splitBy', label: 'Grouping variable', multiple: true, ...FAC, optional: true },
    ],
    options: [
      b('n', 'N (number of cases)', true, 'Sample'),
      b('missing', 'Number of missing values', true, 'Sample'),
      b('mean', 'Mean', true, 'Central tendency'),
      b('median', 'Median', true, 'Central tendency'),
      b('mode', 'Mode', false, 'Central tendency'),
      b('sum', 'Sum', false, 'Central tendency'),
      b('sd', 'Std. deviation (SD)', true, 'Dispersion'),
      b('variance', 'Variance', false, 'Dispersion'),
      b('range', 'Range', false, 'Dispersion'),
      b('min', 'Minimum', true, 'Dispersion'),
      b('max', 'Maximum', true, 'Dispersion'),
      b('iqr', 'Interquartile range (IQR)', false, 'Dispersion'),
      b('se', 'Std. error of the mean (SE)', false, 'Dispersion'),
      b('ci', 'Confidence interval for the mean', false, 'Dispersion'),
      b('pcEqGr', 'Quartiles', false, 'Percentiles'),
      b('skew', 'Skewness', false, 'Distribution shape'),
      b('kurt', 'Kurtosis', false, 'Distribution shape'),
      b('sw', 'Shapiro-Wilk normality test', false, 'Distribution shape'),
      b('hist', 'Histogram', false, 'Plots'),
      b('dens', 'Density curve', false, 'Plots'),
      b('box', 'Boxplot', false, 'Plots'),
      b('bar', 'Bar chart (categorical variables)', false, 'Plots'),
      b('qq', 'Q-Q plot', false, 'Plots'),
    ],
    build(o) {
      return defaultBuild(this, o, { pcNEqGr: 4, freq: false });
    },
    explain:
      'The mean and standard deviation describe the central tendency and dispersion of a continuous variable; skewness and kurtosis close to 0 indicate an approximately normal distribution. A Shapiro-Wilk p value below .05 indicates that the data deviate significantly from a normal distribution.',
  },
  {
    id: 'frequencies',
    menu: 'Descriptive statistics',
    title: 'Frequencies',
    titleEn: 'Frequencies',
    fn: 'descriptives',
    phase: 1,
    slots: [{ name: 'vars', label: 'Variables (nominal or ordinal)', multiple: true, ...FAC }],
    options: [b('bar', 'Bar chart', false, 'Plots'), b('mode', 'Mode', false, 'Statistics')],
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
    explain: 'The frequency table lists the count, percent and cumulative percent for each category.',
  },

  // ------------------------------------------------------------------ t 檢定
  {
    id: 'ttestOneS',
    menu: 't-Tests',
    title: 'One-Sample t-Test',
    titleEn: 'One Sample T-Test',
    fn: 'ttestOneS',
    phase: 1,
    slots: [{ name: 'vars', label: 'Test variables', multiple: true, ...NUM }],
    options: [
      { name: 'testValue', type: 'number', label: 'Test value', default: 0, step: 1, group: 'Hypothesis' },
      {
        name: 'hypothesis',
        type: 'choice',
        label: 'Alternative hypothesis',
        default: 'dt',
        choices: [
          { value: 'dt', label: '≠ test value (two-tailed)' },
          { value: 'gt', label: '> test value' },
          { value: 'lt', label: '< test value' },
        ],
        group: 'Hypothesis',
      },
      b('students', "Student's t", true, 'Tests'),
      b('wilcoxon', 'Wilcoxon signed-rank test', false, 'Tests'),
      b('meanDiff', 'Mean difference', true, 'Additional statistics'),
      b('ci', 'Confidence interval for the mean difference', true, 'Additional statistics'),
      ciWidth('Additional statistics'),
      b('effectSize', 'Effect size (Cohen\'s d)', true, 'Additional statistics'),
      b('desc', 'Descriptive statistics', true, 'Additional statistics'),
      b('norm', 'Normality test (Shapiro-Wilk)', false, 'Assumption checks'),
      b('qq', 'Q-Q plot', false, 'Assumption checks'),
      b('plots', 'Means plot', false, 'Plots'),
    ],
    explain: 'Tests whether the sample mean differs from the specified test value. When the p value is below .05, reject the null hypothesis that “the population mean equals the test value”.',
  },
  {
    id: 'ttestIS',
    menu: 't-Tests',
    title: 'Independent-Samples t-Test',
    titleEn: 'Independent Samples T-Test',
    fn: 'ttestIS',
    phase: 1,
    slots: [
      { name: 'vars', label: 'Dependent variable', multiple: true, ...NUM },
      { name: 'group', label: 'Grouping variable (exactly two groups)', multiple: false, ...FAC },
    ],
    options: [
      b('students', 'Student\'s t (equal variances assumed)', true, 'Tests'),
      b('welchs', 'Welch\'s t (equal variances not assumed)', true, 'Tests'),
      b('mann', 'Mann-Whitney U', false, 'Tests'),
      { name: 'hypothesis', type: 'choice', label: 'Alternative hypothesis', default: 'different', choices: HYP_IS, group: 'Hypothesis' },
      b('meanDiff', 'Mean difference and standard error', true, 'Additional statistics'),
      b('ci', 'Confidence interval for the mean difference', true, 'Additional statistics'),
      ciWidth('Additional statistics'),
      b('effectSize', 'Effect size (Cohen\'s d)', true, 'Additional statistics'),
      b('desc', 'Group descriptives', true, 'Additional statistics'),
      b('eqv', 'Homogeneity of variance test (Levene)', true, 'Assumption checks'),
      b('norm', 'Normality test (Shapiro-Wilk)', false, 'Assumption checks'),
      b('qq', 'Q-Q plot', false, 'Assumption checks'),
      b('plots', 'Means plot', false, 'Plots'),
    ],
    explain:
      'Compares the means of two independent groups. Check Levene\'s test first: if p ≥ .05, Student\'s t can be used; p < .05 indicates that the two group variances are unequal, so Welch\'s t should be used.',
  },
  {
    id: 'ttestPS',
    menu: 't-Tests',
    title: 'Paired-Samples t-Test',
    titleEn: 'Paired Samples T-Test',
    fn: 'ttestPS',
    phase: 1,
    slots: [{ name: 'pairs', label: 'Paired variables', multiple: true, ...NUM, kind: 'pairs' }],
    options: [
      b('students', "Student's t", true, 'Tests'),
      b('wilcoxon', 'Wilcoxon signed-rank test', false, 'Tests'),
      { name: 'hypothesis', type: 'choice', label: 'Alternative hypothesis', default: 'different', choices: HYP_PS, group: 'Hypothesis' },
      b('meanDiff', 'Mean difference and standard error', true, 'Additional statistics'),
      b('ci', 'Confidence interval for the mean difference', true, 'Additional statistics'),
      ciWidth('Additional statistics'),
      b('effectSize', 'Effect size (Cohen\'s d)', true, 'Additional statistics'),
      b('desc', 'Descriptive statistics', true, 'Additional statistics'),
      b('norm', 'Normality test (Shapiro-Wilk)', false, 'Assumption checks'),
      b('qq', 'Q-Q plot', false, 'Assumption checks'),
      b('plots', 'Means plot', false, 'Plots'),
    ],
    build(o) {
      const raw = (o.slots.pairs ?? []) as { i1: string | null; i2: string | null }[];
      const pairs = raw.filter((p) => p && typeof p === 'object' && p.i1 && p.i2) as { i1: string; i2: string }[];
      if (pairs.length === 0) return { kind: 'incomplete', message: tx('Specify at least one pair of variables (two variables per pair)') };
      const roles: Record<string, Role> = {};
      for (const p of pairs) {
        roles[p.i1] = 'numeric';
        roles[p.i2] = 'numeric';
      }
      const args: Record<string, unknown> = { pairs };
      for (const od of this.options) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'ttestPS', args, roles } };
    },
    explain: 'Compares the mean difference between two measurements of the same subjects, such as a pretest and a posttest.',
  },
];
