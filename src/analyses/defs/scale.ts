// 量表、因素分析、類別資料與無母數檢定的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { FAC, NUM, N_FACTOR, ROTATIONS, b, blockSlots, buildLogistic, ciWidth, defaultBuild, need, q, vars } from './common';
import { tx } from '../../i18n';

export const SCALE: AnalysisDef[] = [
  // -------------------------------------------------------------- 量表與因素
  {
    id: 'reliability',
    menu: 'Scale and Factor',
    title: 'Reliability Analysis',
    titleEn: 'Reliability Analysis',
    fn: 'reliability',
    phase: 2,
    slots: [
      { name: 'vars', label: 'Items', multiple: true, ...NUM, min: 2 },
      { name: 'revItems', label: 'Reverse-scored items (must also be in Items)', multiple: true, ...NUM, optional: true },
    ],
    options: [
      b('alphaScale', "Cronbach's α", true, 'Scale statistics'),
      b('omegaScale', "McDonald's ω", true, 'Scale statistics'),
      b('meanScale', 'Mean value', false, 'Scale statistics'),
      b('sdScale', 'Std. deviation', false, 'Scale statistics'),
      b('alphaItems', 'α if item deleted', true, 'Item statistics'),
      b('omegaItems', 'ω if item deleted', false, 'Item statistics'),
      b('itemRestCor', 'Item-rest correlation', true, 'Item statistics'),
      b('meanItems', 'Mean value', false, 'Item statistics'),
      b('sdItems', 'Std. deviation', false, 'Item statistics'),
    ],
    build(o) {
      const items = vars(o, 'vars');
      const rev = vars(o, 'revItems').filter((v) => items.includes(v));
      const built = defaultBuild(this, o, {}, ['revItems']);
      if (built.kind === 'jmv' && rev.length) built.req.args.revItems = rev;
      return built;
    },
    explain:
      'Cronbach\'s α measures the internal consistency of a scale; .70 or higher is generally considered acceptable. If “α if item deleted” is clearly higher than the overall α, that item is inconsistent with the others; consider dropping it or checking whether it is a reverse-scored item.',
  },
  {
    id: 'efa',
    menu: 'Scale and Factor',
    title: 'Exploratory Factor Analysis',
    titleEn: 'Exploratory Factor Analysis',
    fn: 'efa',
    phase: 2,
    slots: [{ name: 'vars', label: 'Variables', multiple: true, ...NUM, min: 3 }],
    options: [
      {
        name: 'extraction',
        type: 'choice',
        label: 'Extraction method',
        default: 'pa',
        choices: [
          { value: 'pa', label: 'Principal axis' },
          { value: 'minres', label: 'Minimum residual' },
          { value: 'ml', label: 'Maximum likelihood' },
        ],
        group: 'Method',
      },
      { name: 'rotation', type: 'choice', label: 'Rotation method', default: 'varimax', choices: ROTATIONS, group: 'Method' },
      { name: 'nFactorMethod', type: 'choice', label: 'Number of factors', default: 'eigen', choices: N_FACTOR, group: 'Number of factors' },
      { name: 'minEigen', type: 'number', label: 'Eigenvalue threshold', default: 1, min: 0, step: 0.1, group: 'Number of factors', enabledIf: 'nFactorMethod=eigen' },
      { name: 'nFactors', type: 'number', label: 'Fixed number of factors', default: 1, min: 1, step: 1, group: 'Number of factors', enabledIf: 'nFactorMethod=fixed' },
      { name: 'hideLoadings', type: 'number', label: 'Hide loadings below this value', default: 0.3, min: 0, max: 1, step: 0.05, group: 'Display' },
      b('sortLoadings', 'Sort by loading size', false, 'Display'),
      b('factorSummary', 'Variance explained', true, 'Additional statistics'),
      b('eigen', 'Initial eigenvalues', false, 'Additional statistics'),
      b('factorCor', 'Factor correlations', false, 'Additional statistics'),
      b('modelFit', 'Model fit measures', false, 'Additional statistics'),
      b('kmo', 'KMO measure of sampling adequacy', true, 'Assumption checks'),
      b('bartlett', 'Bartlett\'s test of sphericity', true, 'Assumption checks'),
      b('screePlot', 'Scree plot', false, 'Plots'),
    ],
    explain:
      'A KMO above .60 together with a significant Bartlett\'s test of sphericity indicates the data are suitable for factor analysis. The larger the absolute value of a factor loading, the stronger the relationship between the item and that factor; uniqueness equals 1 minus the communality.',
  },
  {
    id: 'pca',
    menu: 'Scale and Factor',
    title: 'Principal Component Analysis',
    titleEn: 'Principal Component Analysis',
    fn: 'pca',
    phase: 2,
    slots: [{ name: 'vars', label: 'Variables', multiple: true, ...NUM, min: 3 }],
    options: [
      { name: 'rotation', type: 'choice', label: 'Rotation method', default: 'varimax', choices: ROTATIONS, group: 'Method' },
      { name: 'nFactorMethod', type: 'choice', label: 'Number of components', default: 'eigen', choices: N_FACTOR, group: 'Number of components' },
      { name: 'minEigen', type: 'number', label: 'Eigenvalue threshold', default: 1, min: 0, step: 0.1, group: 'Number of components', enabledIf: 'nFactorMethod=eigen' },
      { name: 'nFactors', type: 'number', label: 'Fixed number of components', default: 1, min: 1, step: 1, group: 'Number of components', enabledIf: 'nFactorMethod=fixed' },
      { name: 'hideLoadings', type: 'number', label: 'Hide loadings below this value', default: 0.3, min: 0, max: 1, step: 0.05, group: 'Display' },
      b('sortLoadings', 'Sort by loading size', false, 'Display'),
      b('factorSummary', 'Variance explained', true, 'Additional statistics'),
      b('eigen', 'Initial eigenvalues', false, 'Additional statistics'),
      b('factorCor', 'Component correlations', false, 'Additional statistics'),
      b('kmo', 'KMO measure of sampling adequacy', true, 'Assumption checks'),
      b('bartlett', 'Bartlett\'s test of sphericity', true, 'Assumption checks'),
      b('screePlot', 'Scree plot', false, 'Plots'),
    ],
    explain: 'Principal component analysis condenses several correlated variables into a few components. Components with eigenvalues greater than 1 are usually retained, or the elbow of the scree plot is used as a guide.',
  },

  // ---------------------------------------------------------------- 類別資料
  {
    id: 'propTestN',
    menu: 'Categorical Data',
    title: 'Chi-Square Goodness-of-Fit Test',
    titleEn: 'χ² Goodness of Fit',
    fn: 'propTestN',
    phase: 1,
    slots: [{ name: 'var', label: 'Variables', multiple: false, ...FAC }],
    options: [
      b('expected', 'Expected counts', true, 'Additional statistics'),
      {
        name: 'ratio',
        type: 'text',
        label: 'Expected proportions (in category order, separated by commas; leave blank for equal categories)',
        default: '',
        placeholder: 'e.g. 1,1,2',
        group: 'Expected proportions',
      },
    ],
    build(o) {
      const v = vars(o, 'var');
      const bad = need(v.length === 1, tx('Specify “Variable”'));
      if (bad) return bad;
      const args: Record<string, unknown> = { var: v[0], expected: o.opts.expected ?? true };
      const txt = String(o.opts.ratio ?? '').trim();
      if (txt) {
        const nums = txt.split(/[,，\s]+/).filter(Boolean).map(Number);
        if (nums.some((x) => !Number.isFinite(x) || x <= 0)) return { kind: 'incomplete', message: tx('Expected proportions must be positive numbers separated by commas, e.g. 1,1,2') };
        args.ratio = nums;
      }
      return { kind: 'jmv', req: { fn: 'propTestN', args, roles: { [v[0]]: 'factor' } } };
    },
    explain: 'Tests whether the observed frequency distribution of a categorical variable matches the expected proportions.',
  },
  {
    id: 'contTables',
    menu: 'Categorical Data',
    title: 'Chi-Square Test of Independence',
    titleEn: 'χ² Test of Association',
    fn: 'contTables',
    phase: 1,
    slots: [
      { name: 'rows', label: 'Row variable', multiple: false, ...FAC },
      { name: 'cols', label: 'Column variable', multiple: false, ...FAC },
      { name: 'layers', label: 'Layer variable', multiple: true, ...FAC, optional: true },
    ],
    options: [
      b('chiSq', 'χ² test', true, 'Tests'),
      b('chiSqCorr', 'χ² continuity correction (Yates)', false, 'Tests'),
      b('likeRat', 'Likelihood ratio test', false, 'Tests'),
      b('fisher', 'Fisher\'s exact test', false, 'Tests'),
      b('phiCra', 'Phi and Cramér\'s V', true, 'Strength of association'),
      b('contCoef', 'Contingency coefficient', false, 'Strength of association'),
      b('obs', 'Observed counts', true, 'Cells'),
      b('exp', 'Expected counts', false, 'Cells'),
      b('pcRow', 'Row percentages', false, 'Cells'),
      b('pcCol', 'Column percentages', false, 'Cells'),
      b('pcTot', 'Total percentages', false, 'Cells'),
      b('barplot', 'Bar chart', false, 'Plots'),
    ],
    explain:
      'Tests whether two categorical variables are associated. When more than 20% of the cells have expected counts below 5 the χ² test is unreliable; for a 2×2 table use Fisher\'s exact test instead. Cramér\'s V gives the strength of association and ranges from 0 to 1.',
  },


  // ------------------------------------------------------------ 無母數與其他
  {
    id: 'anovaNP',
    menu: 'ANOVA',
    title: 'Kruskal-Wallis Test',
    titleEn: 'Kruskal-Wallis (One-Way ANOVA, Non-parametric)',
    fn: 'anovaNP',
    phase: 2,
    slots: [
      { name: 'deps', label: 'Dependent variable', multiple: true, ...NUM },
      { name: 'group', label: 'Grouping variable', multiple: false, ...FAC },
    ],
    options: [
      b('es', 'Effect size ε²', true, 'Additional statistics'),
      b('pairs', 'Pairwise comparisons (DSCF)', false, 'Post hoc tests'),
      b('pairsDunn', 'Pairwise comparisons (Dunn)', false, 'Post hoc tests'),
    ],
    explain: 'Compares whether three or more groups have the same distribution when the dependent variable is not normal or is ordinal; it is the nonparametric alternative to one-way ANOVA.',
  },
  {
    id: 'anovaRMNP',
    menu: 'ANOVA',
    title: 'Friedman Test',
    titleEn: 'Friedman (Repeated Measures, Non-parametric)',
    fn: 'anovaRMNP',
    phase: 2,
    slots: [{ name: 'measures', label: 'Repeated Measures', multiple: true, ...NUM, min: 2 }],
    options: [b('pairs', 'Pairwise comparisons (Durbin-Conover)', false, 'Post hoc tests'), b('desc', 'Descriptive statistics', true, 'Additional statistics'), b('plots', 'Descriptive plots', false, 'Plots')],
    explain: 'Used when the same subjects are measured three or more times and the data are not normal or are ordinal; it is the nonparametric alternative to repeated measures ANOVA.',
  },
  {
    id: 'corrPart',
    menu: 'Correlation and Regression',
    title: 'Partial Correlation',
    titleEn: 'Partial Correlation',
    fn: 'corrPart',
    phase: 2,
    slots: [
      { name: 'vars', label: 'Variables', multiple: true, ...NUM, min: 2 },
      { name: 'controls', label: 'Control variables', multiple: true, ...NUM },
    ],
    options: [
      b('pearson', 'Pearson', true, 'Correlation coefficients'),
      b('spearman', 'Spearman', false, 'Correlation coefficients'),
      b('kendall', "Kendall's tau-b", false, 'Correlation coefficients'),
      {
        name: 'type',
        type: 'choice',
        label: 'Type',
        default: 'part',
        choices: [
          { value: 'part', label: 'Partial' },
          { value: 'semi', label: 'Semipartial' },
        ],
        group: 'Correlation coefficients',
      },
      b('sig', 'Significance (p value)', true, 'Additional statistics'),
      b('flag', 'Flag significant correlations', true, 'Additional statistics'),
      b('n', 'Sample size (N)', true, 'Additional statistics'),
    ],
    explain: 'A partial correlation is the correlation between two variables after removing the influence of the control variables. If it is clearly smaller than the original correlation, part of the original relationship was due to the control variables.',
  },
  {
    id: 'logRegMulti',
    menu: 'Correlation and Regression',
    title: 'Multinomial Logistic Regression',
    titleEn: 'Multinomial Logistic Regression',
    fn: 'logRegMulti',
    phase: 2,
    slots: [{ name: 'dep', label: 'Dependent variable (three or more categories)', multiple: false, accepts: ['nominal', 'ordinal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', 'Deviance', true, 'Model fit'),
      b('aic', 'AIC', true, 'Model fit'),
      b('bic', 'BIC', false, 'Model fit'),
      b('modelTest', 'Overall model χ² test', true, 'Model fit'),
      { name: 'pseudoR2', type: 'multi', label: 'Pseudo R²', default: ['r2mf', 'r2cs', 'r2n'], choices: [{ value: 'r2mf', label: 'McFadden' }, { value: 'r2cs', label: 'Cox & Snell' }, { value: 'r2n', label: 'Nagelkerke' }], group: 'Model fit' },
      b('omni', 'Likelihood ratio test for each predictor', false, 'Coefficients'),
      b('ci', 'Confidence intervals for coefficients', false, 'Coefficients'),
      b('OR', 'Odds ratio', true, 'Coefficients'),
      b('ciOR', 'Confidence interval for the odds ratio', false, 'Coefficients', 'OR'),
    ],
    build(o) {
      return buildLogistic(this, o, 'logRegMulti');
    },
    explain: 'Used when the dependent variable has three or more unordered categories. Each set of coefficients gives the log odds of that category relative to the reference category.',
  },
  {
    id: 'logRegOrd',
    menu: 'Correlation and Regression',
    title: 'Ordinal Logistic Regression',
    titleEn: 'Ordinal Logistic Regression',
    fn: 'logRegOrd',
    phase: 2,
    slots: [{ name: 'dep', label: 'Dependent variable (ordered categories)', multiple: false, accepts: ['ordinal', 'nominal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', 'Deviance', true, 'Model fit'),
      b('aic', 'AIC', true, 'Model fit'),
      b('bic', 'BIC', false, 'Model fit'),
      b('modelTest', 'Overall model χ² test', true, 'Model fit'),
      { name: 'pseudoR2', type: 'multi', label: 'Pseudo R²', default: ['r2mf', 'r2cs', 'r2n'], choices: [{ value: 'r2mf', label: 'McFadden' }, { value: 'r2cs', label: 'Cox & Snell' }, { value: 'r2n', label: 'Nagelkerke' }], group: 'Model fit' },
      b('omni', 'Likelihood ratio test for each predictor', false, 'Coefficients'),
      b('thres', 'Thresholds', false, 'Coefficients'),
      b('ci', 'Confidence intervals for coefficients', false, 'Coefficients'),
      b('OR', 'Odds ratio', true, 'Coefficients'),
      b('ciOR', 'Confidence interval for the odds ratio', false, 'Coefficients', 'OR'),
    ],
    build(o) {
      return buildLogistic(this, o, 'logRegOrd');
    },
    explain: 'Used when the dependent variable has ordered categories (for example low, medium, high). The categories are ordered by their numeric codes, from smallest to largest.',
  },
  {
    id: 'mancova',
    menu: 'ANOVA',
    title: 'Multivariate ANOVA (MANOVA)',
    titleEn: 'MANOVA / MANCOVA',
    fn: 'mancova',
    phase: 2,
    slots: [
      { name: 'deps', label: 'Dependent variable', multiple: true, ...NUM, min: 2 },
      { name: 'factors', label: 'Fixed factors', multiple: true, ...FAC },
      { name: 'covs', label: 'Covariates', multiple: true, ...NUM, optional: true },
    ],
    options: [
      {
        name: 'multivar',
        type: 'multi',
        label: 'Multivariate statistics',
        default: ['pillai', 'wilks', 'hotel', 'roy'],
        choices: [
          { value: 'pillai', label: "Pillai's Trace" },
          { value: 'wilks', label: "Wilks' Lambda" },
          { value: 'hotel', label: "Hotelling's Trace" },
          { value: 'roy', label: "Roy's Largest Root" },
        ],
        group: 'Tests',
      },
      b('boxM', 'Box\'s M test for homogeneity of covariance matrices', false, 'Assumption checks'),
      b('shapiro', 'Shapiro-Wilk test of multivariate normality', false, 'Assumption checks'),
      b('qqPlot', 'Multivariate Q-Q plot', false, 'Assumption checks'),
    ],
    explain: 'Tests the effect of the factors on several dependent variables at once. After a significant multivariate test, look at the univariate tests for each dependent variable.',
  },
  {
    id: 'cfa',
    menu: 'Scale and Factor',
    title: 'Confirmatory Factor Analysis',
    titleEn: 'Confirmatory Factor Analysis',
    fn: 'cfa',
    phase: 2,
    slots: [
      { name: 'f1', label: 'Items of factor 1', multiple: true, ...NUM, min: 2 },
      { name: 'f2', label: 'Items of factor 2', multiple: true, ...NUM, optional: true },
      { name: 'f3', label: 'Items of factor 3', multiple: true, ...NUM, optional: true },
      { name: 'f4', label: 'Items of factor 4', multiple: true, ...NUM, optional: true },
    ],
    options: [
      { name: 'label1', type: 'text', label: 'Factor 1 name', default: 'Factor 1', group: 'Factor names' },
      { name: 'label2', type: 'text', label: 'Factor 2 name', default: 'Factor 2', group: 'Factor names' },
      { name: 'label3', type: 'text', label: 'Factor 3 name', default: 'Factor 3', group: 'Factor names' },
      { name: 'label4', type: 'text', label: 'Factor 4 name', default: 'Factor 4', group: 'Factor names' },
      b('estTest', 'Significance tests for estimates', true, 'Estimates'),
      b('stdEst', 'Standardized estimates', true, 'Estimates'),
      b('ci', 'Confidence intervals', false, 'Estimates'),
      b('factCovEst', 'Factor covariances', true, 'Estimates'),
      b('modelTest', 'Model χ² test', true, 'Model fit'),
      {
        name: 'fitMeasures',
        type: 'multi',
        label: 'Fit measures',
        default: ['cfi', 'tli', 'srmr', 'rmsea'],
        choices: [
          { value: 'cfi', label: 'CFI' },
          { value: 'tli', label: 'TLI' },
          { value: 'srmr', label: 'SRMR' },
          { value: 'rmsea', label: 'RMSEA' },
          { value: 'aic', label: 'AIC' },
          { value: 'bic', label: 'BIC' },
        ],
        group: 'Model fit',
      },
      b('mi', 'Modification indices', false, 'Additional output'),
      b('corRes', 'Residual correlation matrix', false, 'Additional output'),
    ],
    build(o) {
      const factors: { label: string; vars: string[] }[] = [];
      const roles: Record<string, Role> = {};
      for (const k of [1, 2, 3, 4]) {
        const vs = vars(o, `f${k}`);
        if (!vs.length) continue;
        if (vs.length < 2) return { kind: 'incomplete', message: tx('“Items of factor {0}” needs at least 2 variables', k) };
        vs.forEach((v) => (roles[v] = 'numeric'));
        factors.push({ label: String(o.opts[`label${k}`] ?? tx('Factor {0}', k)).trim() || tx('Factor {0}', k), vars: vs });
      }
      if (!factors.length) return { kind: 'incomplete', message: tx('Specify “Items of factor 1”') };
      const all = factors.flatMap((f) => f.vars);
      if (new Set(all).size !== all.length) return { kind: 'incomplete', message: tx('An item cannot belong to two factors at once') };
      const args: Record<string, unknown> = { factors, resCov: null };
      for (const od of this.options) if (!od.name.startsWith('label')) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'cfa', args, roles } };
    },
    explain: 'Tests whether the items fit a factor structure specified in advance. CFI and TLI above .90 (or .95), RMSEA below .08 (or .06) and SRMR below .08 are commonly used as guidelines for good fit.',
  },
  {
    id: 'propTest2',
    menu: 'Categorical Data',
    title: 'Binomial Test',
    titleEn: 'Binomial Test',
    fn: 'propTest2',
    phase: 2,
    slots: [{ name: 'vars', label: 'Variables (two categories)', multiple: true, ...FAC }],
    options: [
      { name: 'testValue', type: 'number', label: 'Test proportion', default: 0.5, min: 0.01, max: 0.99, step: 0.05, group: 'Hypothesis' },
      {
        name: 'hypothesis',
        type: 'choice',
        label: 'Alternative hypothesis',
        default: 'notequal',
        choices: [
          { value: 'notequal', label: '≠ test proportion (two-tailed)' },
          { value: 'greater', label: '> test proportion' },
          { value: 'less', label: '< test proportion' },
        ],
        group: 'Hypothesis',
      },
      b('ci', 'Confidence intervals', true, 'Additional statistics'),
      ciWidth('Additional statistics'),
    ],
    explain: 'Tests whether the proportion of a category equals the specified proportion. The table lists the test result for each category separately.',
  },
  {
    id: 'contTablesPaired',
    menu: 'Categorical Data',
    title: 'McNemar Test',
    titleEn: 'McNemar Test (Paired Samples)',
    fn: 'contTablesPaired',
    phase: 2,
    slots: [
      { name: 'rows', label: 'First measurement (rows)', multiple: false, ...FAC },
      { name: 'cols', label: 'Second measurement (columns)', multiple: false, ...FAC },
    ],
    options: [
      b('chiSq', 'McNemar χ²', true, 'Tests'),
      b('chiSqCorr', 'χ² continuity correction', false, 'Tests'),
      b('exact', 'Exact test (binomial distribution; the McNemar test in SPSS)', true, 'Tests'),
      b('pcRow', 'Row percentages', false, 'Cells'),
      b('pcCol', 'Column percentages', false, 'Cells'),
    ],
    build(o) {
      const built = defaultBuild(this, o, {}, ['exact']);
      if (built.kind === 'jmv' && o.opts.exact !== false) built.req.extra = [{ fn: 'mcnemar_exact', args: { rows: vars(o, 'rows')[0], cols: vars(o, 'cols')[0] } }];
      return built;
    },
    syntaxExtra: (o) =>
      o.opts.exact !== false ? tx('local({ t <- table(data[[{0}]], data[[{1}]]); binom.test(t[1, 2], t[1, 2] + t[2, 1]) })  # exact test', q(vars(o, 'rows')[0]), q(vars(o, 'cols')[0])) : '',
    explain: 'Tests whether the proportions on two dichotomous variables changed for the same subjects, for example pass rates at pretest and posttest. The two variables must have the same categories.',
  },
  {
    id: 'logLinear',
    menu: 'Categorical Data',
    title: 'Log-Linear Model',
    titleEn: 'Log-Linear Regression',
    fn: 'logLinear',
    phase: 2,
    slots: [
      { name: 'factors', label: 'Factors', multiple: true, ...FAC, min: 2 },
      { name: 'counts', label: 'Counts variable (when data are already aggregated)', multiple: false, ...NUM, optional: true },
    ],
    options: [
      b('interactions', 'Include all two-way interactions', true, 'Model'),
      b('dev', 'Deviance', true, 'Model fit'),
      b('aic', 'AIC', true, 'Model fit'),
      b('modelTest', 'Overall model χ² test', true, 'Model fit'),
      b('omni', 'Likelihood ratio tests for each term', true, 'Coefficients'),
      b('ci', 'Confidence intervals for coefficients', false, 'Coefficients'),
      b('RR', 'Rate ratio', false, 'Coefficients'),
    ],
    build(o) {
      const factors = vars(o, 'factors');
      const counts = vars(o, 'counts');
      const bad = need(factors.length >= 2, tx('“Factors” needs at least 2 variables'));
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
    explain: 'Analyzes the associations among several categorical variables. A significant interaction term means those two variables are associated.',
  },
];
