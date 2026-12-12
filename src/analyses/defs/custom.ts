// jmv 沒有、由 R 端自行實作的分析的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { ALL, FAC, NUM, b, ciWidth, defaultBuild, need, rValue, vars } from './common';
import { tx } from '../../i18n';

export const CUSTOM: AnalysisDef[] = [
  // ------------------------------------------- jmv 沒有的分析（runtime.R 自行實作）
  {
    id: 'stepReg',
    menu: 'Correlation and Regression',
    title: 'Linear Regression (Stepwise Selection)',
    titleEn: 'Stepwise Regression',
    fn: 'stepreg',
    pkg: 'pu',
    rName: 'stats::lm (stepwise selection)',
    phase: 2,
    slots: [
      { name: 'dep', label: 'Dependent variable', multiple: false, ...NUM },
      { name: 'forced', label: 'Block 1: forced-entry predictors (optional)', multiple: true, ...NUM, optional: true, hint: 'These variables enter the model first with the “Enter” method and are never removed (hierarchical stepwise regression).' },
      { name: 'covs', label: 'Candidate predictors for stepwise selection (continuous)', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: 'Candidate predictors for stepwise selection (categorical)', multiple: true, ...FAC, optional: true, hint: 'Automatically coded as dummy variables (first category as the reference group); each dummy variable enters or leaves the model on its own.' },
    ],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: 'Selection method',
        default: 'stepwise',
        choices: [
          { value: 'stepwise', label: 'Stepwise' },
          { value: 'forward', label: 'Forward' },
          { value: 'backward', label: 'Backward' },
        ],
        group: 'Selection method',
      },
      { name: 'pin', type: 'number', label: 'Probability of F to enter (PIN)', default: 0.05, min: 0.001, max: 0.99, step: 0.01, group: 'Selection method', enabledIf: 'method!=backward' },
      { name: 'pout', type: 'number', label: 'Probability of F to remove (POUT)', default: 0.1, min: 0.001, max: 0.99, step: 0.01, group: 'Selection method', enabledIf: 'method!=forward' },
      b('excluded', 'Excluded variables at each step', true, 'Statistics'),
      b('ci', 'Confidence intervals for coefficients', false, 'Statistics'),
      ciWidth('Statistics'),
      b('collin', 'Collinearity diagnostics (VIF, tolerance)', false, 'Statistics'),
    ],
    build(o) {
      const built = defaultBuild(this, o);
      if (built.kind !== 'jmv') return built;
      const pin = Number(o.opts.pin ?? 0.05), pout = Number(o.opts.pout ?? 0.1);
      const dep = vars(o, 'dep')[0];
      const forced = vars(o, 'forced'), cands = [...vars(o, 'covs').filter((v) => !forced.includes(v)), ...vars(o, 'factors')];
      if ([...forced, ...cands].includes(dep)) return { kind: 'incomplete', message: tx('The dependent variable cannot also be a predictor') };
      if (cands.length < 1) return { kind: 'incomplete', message: tx('Specify at least one candidate predictor for stepwise selection') };
      if ((o.opts.method ?? 'stepwise') === 'stepwise' && pin > pout) return { kind: 'incomplete', message: tx('The probability to enter (PIN) cannot be greater than the probability to remove (POUT)') };
      return built;
    },
    syntax: (o) => {
      const m = String(o.opts.method ?? 'stepwise');
      const y = vars(o, 'dep')[0];
      const xs = [...vars(o, 'forced'), ...vars(o, 'covs'), ...vars(o, 'factors')];
      return [
        tx('# SPSS stepwise selection is based on the probability of F (PIN = {0}, POUT = {1});', o.opts.pin ?? 0.05, o.opts.pout ?? 0.1),
        tx('# R\'s built-in step() is based on AIC, so the two may select different models. The F tests of add1/drop1 are used below to go step by step: '),
        `d <- na.omit(data[, ${rValue([y, ...xs])}])`,
        `full <- lm(${'`' + y + '`'} ~ ., data = d)`,
        `null <- lm(${'`' + y + '`'} ~ 1, data = d)`,
        m === 'backward' ? tx('drop1(full, test = "F")   # remove the variable with the largest p-value that is >= POUT; repeat until none can be removed') : tx('add1(null, scope = formula(full), test = "F")   # add the variable with the smallest p-value that is <= PIN; repeat until none can be added'),
      ].join('\n');
    },
    explain:
      'The program selects predictors automatically by statistical criteria. At each step the stepwise method adds the variable with the smallest p-value (below the entry criterion), then checks whether any variable already in the model should be removed. Each row of the “Model Summary” is one step, and R² change is the explanatory power added at that step. Stepwise selection easily picks variables that are significant by chance, so the result should be checked against theory or a second data set.',
  },
  {
    id: 'discrim',
    menu: 'Classify',
    title: 'Discriminant Analysis',
    titleEn: 'Discriminant Analysis',
    fn: 'discrim',
    pkg: 'pu',
    rName: 'MASS::lda (canonical discriminant functions)',
    phase: 2,
    slots: [
      { name: 'group', label: 'Grouping variable', multiple: false, ...FAC },
      { name: 'vars', label: 'Independent variables (discriminating variables)', multiple: true, ...NUM },
    ],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: 'Method',
        default: 'enter',
        choices: [
          { value: 'enter', label: 'Enter independents together' },
          { value: 'stepwise', label: 'Stepwise (Wilks\' lambda)' },
        ],
        group: 'Method',
      },
      { name: 'fin', type: 'number', label: 'F to enter', default: 3.84, min: 0.01, max: 100, step: 0.01, group: 'Method', enabledIf: 'method=stepwise' },
      { name: 'fout', type: 'number', label: 'F to remove', default: 2.71, min: 0, max: 100, step: 0.01, group: 'Method', enabledIf: 'method=stepwise' },
      b('means', 'Group means and standard deviations', true, 'Statistics'),
      b('univ', 'Tests of equality of group means (univariate ANOVAs)', true, 'Statistics'),
      b('boxM', 'Box\'s M test of equality of covariance matrices', false, 'Statistics'),
      b('structure', 'Structure matrix', true, 'Statistics'),
      b('unstd', 'Unstandardized function coefficients', false, 'Statistics'),
      b('fisher', 'Fisher\'s linear discriminant (classification) function coefficients', false, 'Statistics'),
      b('classify', 'Classification results', true, 'Classify'),
      b('loo', 'Leave-one-out (cross-validated) classification results', false, 'Classify', 'classify'),
      {
        name: 'prior',
        type: 'choice',
        label: 'Prior probabilities',
        default: 'equal',
        choices: [
          { value: 'equal', label: 'All groups equal' },
          { value: 'size', label: 'Compute from group sizes' },
        ],
        group: 'Classify',
        enabledIf: 'classify',
      },
      b('plot', 'Discriminant function score plot', false, 'Plots'),
    ],
    syntax: (o) =>
      [
        `d <- na.omit(data[, ${rValue([vars(o, 'group')[0], ...vars(o, 'vars')])}])`,
        `fit <- MASS::lda(factor(${'`' + vars(o, 'group')[0] + '`'}) ~ ., data = d${(o.opts.prior ?? 'equal') === 'equal' ? ', prior = rep(1 / nlevels(factor(d[[1]])), nlevels(factor(d[[1]])))' : ''})`,
        tx('fit$scaling                      # unstandardized canonical discriminant function coefficients'),
        tx('table(d[[1]], predict(fit)$class) # classification results'),
      ].join('\n'),
    explain:
      'Finds the linear combinations of variables (discriminant functions) that best separate the groups. A significant chi-square test of Wilks\' Λ means the discriminant functions separate the groups effectively; the larger the absolute value of a standardized coefficient or structure matrix entry, the more that variable matters for separating the groups. “Classification results” give the accuracy when every case is reassigned to a group using the discriminant functions; building the functions and classifying with the same data overestimates accuracy, and the “leave-one-out” results are closer to performance on new data.',
  },
  {
    id: 'mixed',
    menu: 'ANOVA',
    title: 'Linear Mixed Model',
    titleEn: 'Linear Mixed Model',
    fn: 'mixed',
    pkg: 'pu',
    rName: 'lmerTest::lmer',
    phase: 2,
    slots: [
      { name: 'dep', label: 'Dependent variable', multiple: false, ...NUM },
      { name: 'cluster', label: 'Cluster (subject/group) variable', multiple: false, accepts: ALL, role: 'factor', hint: 'For example a student ID (repeated measures) or a class (multilevel data); each cluster has its own random intercept.' },
      { name: 'covs', label: 'Covariates (continuous fixed effects)', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: 'Factors (categorical fixed effects)', multiple: true, ...FAC, optional: true },
      { name: 'slopes', label: 'Random slopes (optional)', multiple: true, ...NUM, optional: true, hint: 'Variables placed here are also used as covariates, and their slopes are allowed to vary across clusters.' },
      { name: 'cluster2', label: 'Second random factor (optional)', multiple: false, accepts: ALL, role: 'factor', optional: true, hint: 'A random intercept for another grouping variable, for example students nested in both classes and schools, or crossed with items.' },
      { name: 'repeated', label: 'Time variable for repeated measures (optional)', multiple: false, accepts: ALL, role: 'factor', optional: true, hint: 'Used with “Repeated covariance structure” below; each subject may have only one record at each time point.' },
    ],
    options: [
      {
        name: 'inter',
        type: 'choice',
        label: 'Fixed-effect interactions',
        default: 'none',
        choices: [
          { value: 'none', label: 'Main effects only' },
          { value: 'factors', label: 'All interactions among factors' },
          { value: 'all2', label: 'All two-way interactions (including covariates)' },
        ],
        group: 'Model',
      },
      {
        name: 'covtype',
        type: 'choice',
        label: 'Repeated covariance structure',
        default: 'none',
        choices: [
          { value: 'none', label: 'None (random intercept model)' },
          { value: 'cs', label: 'Compound symmetry (CS)' },
          { value: 'ar1', label: 'First-order autoregressive, AR(1)' },
          { value: 'un', label: 'Unstructured (UN)' },
        ],
        group: 'Model',
      },
      b('reml', 'Estimate by restricted maximum likelihood (REML)', true, 'Estimation'),
      b('ci', 'Confidence intervals for fixed effects', false, 'Statistics'),
      ciWidth('Statistics'),
      b('icc', 'Intraclass correlation (ICC)', true, 'Statistics'),
    ],
    build(o) {
      const dep = vars(o, 'dep'), cluster = vars(o, 'cluster');
      const slopes = vars(o, 'slopes');
      const covs = [...new Set([...vars(o, 'covs'), ...slopes])];
      const factors = vars(o, 'factors');
      const bad = need(dep.length === 1, tx('Specify the “Dependent variable”')) ?? need(cluster.length === 1, tx('Specify “Cluster (subject/group) variable”'));
      if (bad) return bad;
      if ([...covs, ...factors].includes(cluster[0])) return { kind: 'incomplete', message: tx('The cluster variable cannot also be a fixed effect') };
      const roles: Record<string, Role> = { [dep[0]]: 'numeric', [cluster[0]]: 'factor' };
      covs.forEach((v) => (roles[v] = 'numeric'));
      factors.forEach((v) => (roles[v] = 'factor'));
      const args: Record<string, unknown> = { dep: dep[0], cluster: cluster[0], reml: o.opts.reml ?? true, ci: o.opts.ci ?? false, ciWidth: o.opts.ciWidth ?? 95, icc: o.opts.icc ?? true, inter: o.opts.inter ?? 'none' };
      if (covs.length) args.covs = covs;
      if (factors.length) args.factors = factors;
      if (slopes.length) args.slopes = slopes;
      const c2 = vars(o, 'cluster2')[0], rep = vars(o, 'repeated')[0], covtype = String(o.opts.covtype ?? 'none');
      if (covtype !== 'none' && !rep) return { kind: 'incomplete', message: tx('When a covariance structure is specified, supply the “Time variable for repeated measures”') };
      if (rep && covtype !== 'none') {
        if (rep === cluster[0]) return { kind: 'incomplete', message: tx('The time variable cannot be the same as the cluster variable') };
        if (!roles[rep]) roles[rep] = 'factor';
        args.repeated = rep;
        args.covtype = covtype;
      } else if (c2 && c2 !== cluster[0]) {
        if ([...covs, ...factors].includes(c2)) return { kind: 'incomplete', message: tx('The random factor cannot also be a fixed effect') };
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
      'When data are nested (repeated measurements of the same person, students nested in classes), cases in the same cluster are not independent and ordinary regression underestimates the standard errors. A mixed model handles this by adding a random intercept for each cluster. “Fixed effects” are interpreted as in regression; the ICC is the proportion of variance in the dependent variable that comes from differences between clusters.',
  },
  {
    id: 'survKM',
    menu: 'Survival',
    title: 'Kaplan-Meier Survival Analysis',
    titleEn: 'Kaplan-Meier',
    fn: 'km',
    pkg: 'pu',
    rName: 'survival::survfit',
    phase: 2,
    slots: [
      { name: 'time', label: 'Time', multiple: false, ...NUM },
      { name: 'status', label: 'Status (whether the event occurred)', multiple: false, accepts: ALL, numericOnly: true, role: 'numeric', hint: 'Numeric variable; specify below the value that means “event occurred”; all other values are treated as censored.' },
      { name: 'group', label: 'Factor (compare groups)', multiple: false, ...FAC, optional: true },
      { name: 'strata', label: 'Strata variable (optional)', multiple: false, ...FAC, optional: true, hint: 'Groups are compared within each stratum, and the results are then pooled over strata.' },
    ],
    options: [
      { name: 'event', type: 'number', label: 'Value indicating the event has occurred', default: 1, step: 1, group: 'Event' },
      {
        name: 'tests',
        type: 'multi',
        label: 'Comparison of survival distributions across groups',
        default: ['logrank'],
        choices: [
          { value: 'logrank', label: 'Log Rank' },
          { value: 'breslow', label: 'Breslow' },
          { value: 'tarone', label: 'Tarone-Ware' },
        ],
        group: 'Compare Factor',
      },
      b('pairwise', 'Pairwise comparisons of groups', false, 'Compare Factor'),
      b('table', 'Survival table', false, 'Statistics'),
      b('plot', 'Survival function plot', true, 'Plots'),
      b('ciPlot', 'Show 95% confidence intervals on the plot', false, 'Plots', 'plot'),
      b('censorMarks', 'Mark censored cases', true, 'Plots', 'plot'),
    ],
    syntax: (o) => {
      const g = vars(o, 'group')[0];
      const surv = `survival::Surv(${'`' + vars(o, 'time')[0] + '`'}, ${'`' + vars(o, 'status')[0] + '`'} == ${Number(o.opts.event ?? 1)})`;
      return [`fit <- survival::survfit(${surv} ~ ${g ? '`' + g + '`' : '1'}, data = data)`, 'summary(fit)$table; plot(fit)', ...(g ? [`survival::survdiff(${surv} ~ ${'`' + g + '`'}, data = data)   # Log Rank`] : [])].join('\n');
    },
    explain:
      'Estimates the probability that the event has not yet occurred by a given time. Cases whose observation ends before the event occurs are called censored, and the Kaplan-Meier method uses the information they provide while under observation. The median survival time is the time at which the cumulative survival probability falls to 50%; a significant Log Rank test means the survival curves of the groups differ.',
  },
  {
    id: 'survCox',
    menu: 'Survival',
    title: 'Cox Regression',
    titleEn: 'Cox Regression',
    fn: 'cox',
    pkg: 'pu',
    rName: 'survival::coxph',
    phase: 2,
    slots: [
      { name: 'time', label: 'Time', multiple: false, ...NUM },
      { name: 'status', label: 'Status (whether the event occurred)', multiple: false, accepts: ALL, numericOnly: true, role: 'numeric' },
      { name: 'covs', label: 'Covariates (continuous)', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: 'Covariates (categorical)', multiple: true, ...FAC, optional: true },
      { name: 'strata', label: 'Strata variable (optional)', multiple: false, ...FAC, optional: true, hint: 'Each stratum has its own baseline hazard function.' },
      { name: 'tvars', label: 'Interaction with time, T_ × covariate (optional)', multiple: true, ...NUM, optional: true, hint: 'Time-dependent covariate: lets the effect of this variable change over time; also used to check the proportional hazards assumption.' },
    ],
    options: [
      { name: 'event', type: 'number', label: 'Value indicating the event has occurred', default: 1, step: 1, group: 'Event' },
      {
        name: 'method',
        type: 'choice',
        label: 'Method',
        default: 'enter',
        choices: [
          { value: 'enter', label: 'Enter' },
          { value: 'forward', label: 'Forward: LR' },
          { value: 'backward', label: 'Backward: LR' },
        ],
        group: 'Method',
      },
      { name: 'pin', type: 'number', label: 'Probability for entry', default: 0.05, min: 0.001, max: 0.99, step: 0.01, group: 'Method', enabledIf: 'method=forward' },
      { name: 'pout', type: 'number', label: 'Probability for removal', default: 0.1, min: 0.001, max: 0.99, step: 0.01, group: 'Method', enabledIf: 'method!=enter' },
      {
        name: 'ref',
        type: 'choice',
        label: 'Reference category for categorical covariates',
        default: 'last',
        choices: [
          { value: 'last', label: 'Last category (SPSS default)' },
          { value: 'first', label: 'First category' },
        ],
        group: 'Categorical covariates',
      },
      b('ci', 'Confidence intervals for hazard ratios', true, 'Statistics'),
      ciWidth('Statistics'),
      b('plot', 'Survival function plot (at mean of covariates)', false, 'Plots'),
    ],
    build(o) {
      const built = defaultBuild(this, o);
      if (built.kind !== 'jmv') return built;
      const st = vars(o, 'strata')[0];
      if (st && [...vars(o, 'covs'), ...vars(o, 'factors')].includes(st)) return { kind: 'incomplete', message: tx('The strata variable cannot also be a covariate') };
      return need(vars(o, 'covs').length + vars(o, 'factors').length + vars(o, 'tvars').length > 0, tx('Specify at least one covariate')) ?? built;
    },
    syntax: (o) =>
      `m <- survival::coxph(survival::Surv(${'`' + vars(o, 'time')[0] + '`'}, ${'`' + vars(o, 'status')[0] + '`'} == ${Number(o.opts.event ?? 1)}) ~ ${[...vars(o, 'covs'), ...vars(o, 'factors').map((v) => `factor(\`${v}\`)`)].map((v) => (v.startsWith('factor(') ? v : '`' + v + '`')).join(' + ')}, data = data, ties = "breslow")\nsummary(m)`,
    explain:
      'Analyzes which variables affect how quickly the event occurs. A hazard ratio Exp(B) greater than 1 means each one-unit increase in the variable raises the risk of the event at any time point; less than 1 means the risk is lower. Each group of a categorical variable is compared with the reference category (by default the last category, as in SPSS). Stepwise methods let the program select covariates by statistical criteria; a significant coefficient for T_ × covariate means the effect of that variable changes over time (the proportional hazards assumption is violated).',
  },
];
