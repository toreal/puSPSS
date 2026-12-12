// 相關與迴歸的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { NUM, b, blockSlots, blocks, ciWidth, need, vars } from './common';
import { tx } from '../../i18n';

export const REGRESSION: AnalysisDef[] = [
  // -------------------------------------------------------------- 相關與迴歸
  {
    id: 'corrMatrix',
    menu: 'Correlation and Regression',
    title: 'Correlation',
    titleEn: 'Correlation Matrix',
    fn: 'corrMatrix',
    phase: 1,
    slots: [{ name: 'vars', label: 'Variables', multiple: true, ...NUM, min: 2 }],
    options: [
      b('pearson', 'Pearson product-moment correlation', true, 'Correlation coefficients'),
      b('spearman', 'Spearman rank correlation', false, 'Correlation coefficients'),
      b('kendall', "Kendall's tau-b", false, 'Correlation coefficients'),
      {
        name: 'hypothesis',
        type: 'choice',
        label: 'Alternative hypothesis',
        default: 'corr',
        choices: [
          { value: 'corr', label: 'Correlated (two-tailed)' },
          { value: 'pos', label: 'Positively correlated' },
          { value: 'neg', label: 'Negatively correlated' },
        ],
        group: 'Hypothesis',
      },
      b('sig', 'Significance (p value)', true, 'Additional statistics'),
      b('flag', 'Flag significant correlations (* ** ***)', true, 'Additional statistics'),
      b('n', 'Sample size (N)', true, 'Additional statistics'),
      b('ci', 'Confidence intervals (Pearson)', false, 'Additional statistics'),
      ciWidth('Additional statistics'),
      b('plots', 'Correlation matrix plot', false, 'Plots'),
    ],
    explain:
      'The correlation coefficient r ranges from -1 to 1; a larger absolute value indicates a stronger linear relationship. Correlation does not imply causation. For ordinal data or data that clearly deviate from normality, Spearman rank correlation is recommended.',
  },
  {
    id: 'linReg',
    menu: 'Correlation and Regression',
    title: 'Linear Regression',
    titleEn: 'Linear Regression',
    fn: 'linReg',
    phase: 2,
    slots: [{ name: 'dep', label: 'Dependent variable', multiple: false, ...NUM }, ...blockSlots],
    options: [
      b('r', 'R', true, 'Model fit'),
      b('r2', 'R²', true, 'Model fit'),
      b('r2Adj', 'Adjusted R²', true, 'Model fit'),
      b('modelTest', 'Overall model F test', true, 'Model fit'),
      b('aic', 'AIC', false, 'Model fit'),
      b('bic', 'BIC', false, 'Model fit'),
      b('rmse', 'RMSE', false, 'Model fit'),
      b('anova', 'ANOVA test for each predictor', false, 'Coefficients'),
      b('stdEst', 'Standardized coefficients (β)', true, 'Coefficients'),
      b('ci', 'Confidence intervals for coefficients', false, 'Coefficients'),
      ciWidth('Coefficients'),
      b('collin', 'Collinearity diagnostics (VIF, tolerance)', false, 'Assumption checks'),
      b('durbin', 'Durbin-Watson autocorrelation test', false, 'Assumption checks'),
      b('norm', 'Normality test of residuals', false, 'Assumption checks'),
      b('qqPlot', 'Q-Q plot of residuals', false, 'Assumption checks'),
      b('resPlots', 'Residual plots', false, 'Assumption checks'),
      b('cooks', 'Cook\'s distance summary', false, 'Assumption checks'),
    ],
    build(o) {
      const dep = vars(o, 'dep');
      const bl = blocks(o);
      const bad = need(dep.length === 1, tx('Specify the “Dependent variable”')) ?? need(bl.covs.length + bl.factors.length > 0, tx('Specify at least one independent variable'));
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
      'R² is the proportion of variance in the dependent variable explained by the predictors. The coefficient B is the expected change in the dependent variable for a one-unit increase in the predictor; the standardized coefficient β lets you compare the relative importance of the predictors. A VIF above 10 indicates severe multicollinearity. For stepwise, forward or backward selection, use “Regression → Linear (Stepwise Selection)” instead.',
  },
  {
    id: 'logRegBin',
    menu: 'Correlation and Regression',
    title: 'Binary Logistic Regression',
    titleEn: 'Binomial Logistic Regression',
    fn: 'logRegBin',
    phase: 2,
    slots: [{ name: 'dep', label: 'Dependent variable (two categories)', multiple: false, accepts: ['nominal', 'ordinal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', 'Deviance', true, 'Model fit'),
      b('aic', 'AIC', true, 'Model fit'),
      b('bic', 'BIC', false, 'Model fit'),
      b('modelTest', 'Overall model χ² test', true, 'Model fit'),
      {
        name: 'pseudoR2',
        type: 'multi',
        label: 'Pseudo R²',
        default: ['r2mf', 'r2cs', 'r2n'],
        choices: [
          { value: 'r2mf', label: 'McFadden' },
          { value: 'r2cs', label: 'Cox & Snell' },
          { value: 'r2n', label: 'Nagelkerke' },
          { value: 'r2t', label: 'Tjur' },
        ],
        group: 'Model fit',
      },
      b('omni', 'Likelihood ratio test for each predictor', false, 'Coefficients'),
      b('ci', 'Confidence intervals for coefficients', false, 'Coefficients'),
      b('OR', 'Odds ratio', true, 'Coefficients'),
      b('ciOR', 'Confidence interval for the odds ratio', true, 'Coefficients', 'OR'),
      b('class', 'Classification table', true, 'Prediction'),
      b('acc', 'Accuracy', true, 'Prediction'),
      b('spec', 'Specificity', false, 'Prediction'),
      b('sens', 'Sensitivity', false, 'Prediction'),
      b('auc', 'AUC', true, 'Prediction'),
      b('rocPlot', 'ROC curve', false, 'Prediction'),
      { name: 'cutOff', type: 'number', label: 'Classification cutoff', default: 0.5, min: 0.01, max: 0.99, step: 0.05, group: 'Prediction' },
      b('collin', 'Collinearity diagnostics', false, 'Assumption checks'),
    ],
    build(o) {
      const dep = vars(o, 'dep');
      const bl = blocks(o);
      const bad = need(dep.length === 1, tx('Specify the “Dependent variable”')) ?? need(bl.covs.length + bl.factors.length > 0, tx('Specify at least one independent variable'));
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
      'Use when the dependent variable is dichotomous. An odds ratio above 1 means the odds of the event increase as the predictor increases. The classification table and AUC are used to assess the model\'s predictive ability.',
  },
];
