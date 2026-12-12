import { tx } from '../i18n';
// 把 R / jmv 的錯誤訊息轉成中文，並附上可能原因。

interface Rule {
  re: RegExp;
  msg: (m: RegExpMatchArray) => string;
  hint?: string;
}

const RULES: Rule[] = [
  {
    re: /Grouping variable '(.+)' must have exactly 2 levels/,
    msg: (m) => tx('Grouping variable “{0}” must have exactly two groups', m[1]),
    hint: 'The independent-samples t test can compare only two groups. For three or more groups use one-way ANOVA, or first use “Select Cases” to keep only two groups.',
  },
  { re: /PU_NOVAR:(.+)/, msg: (m) => tx('Variable “{0}” not found', m[1]), hint: 'The variable may have been deleted or renamed; please specify it again.' },
  { re: /PU_NOTNUM:(.+)/, msg: (m) => tx('Variable “{0}” is not numeric and cannot be placed in a field that requires numbers', m[1]), hint: 'Check its type in Variable View, or recode it into numbers first.' },
  { re: /PU_WEIGHTBIG/, msg: () => tx('There are more than 1,000,000 weighted cases; cannot compute'), hint: 'Make sure the weight variable is a “frequency” and not some other number (such as an ID number or an amount of money).' },
  { re: /PU_SPLITMANY/, msg: () => tx('Split File has more than 50 groups'), hint: 'Use a grouping variable with fewer groups, or turn the split off in “Data → Split File”.' },
  { re: /PU_SPLITEMPTY/, msg: () => tx('The grouping variable is entirely missing; there are no cases to analyze'), hint: 'Go to “Data → Split File” to change the grouping variable or turn the split off.' },
  { re: /PU_CLUSTFEW/, msg: () => tx('Too few valid cases to form the requested number of clusters'), hint: 'Reduce the number of clusters, or check the missing values and filter condition. Cases with identical values cannot be assigned to different clusters.' },
  { re: /PU_CLUSTBIG/, msg: () => tx('Hierarchical cluster analysis handles at most 5,000 cases'), hint: 'With more cases, use K-means cluster analysis instead, or filter the cases first.' },
  { re: /PU_STEPNONE/, msg: () => tx('No predictor met the criterion for entry into the model'), hint: 'The p values of all candidate predictors exceed the entry criterion (PIN). You can relax the entry criterion, or use ordinary linear regression (Enter method) instead.' },
  { re: /PU_STEPFIN/, msg: () => tx('F to enter must be greater than F to remove') },
  { re: /PU_BOXM_SINGULAR/, msg: () => tx('Cannot compute Box\'s M: some group has no more cases than there are variables, or the covariance matrix is singular') },
  { re: /PU_MEMBERBIG/, msg: () => tx('There are more than 1,000 cases; the cluster membership table is not shown'), hint: 'Click “Save as new variable” to save cluster membership as a variable.' },
  { re: /PU_WITHINBIG/, msg: () => tx('Within-groups linkage handles at most 500 cases'), hint: 'Use another cluster method, or filter the cases first.' },
  { re: /PU_SIMMETHOD/, msg: () => tx('Ward\'s method, centroid clustering and median clustering work only with distance measures, not with correlation or cosine'), hint: 'Use between-groups linkage, within-groups linkage, nearest neighbor or furthest neighbor instead, or choose squared Euclidean distance.' },
  { re: /PU_SIMVARS/, msg: () => tx('Pearson correlation and cosine require at least 2 variables') },
  { re: /PU_SIMCONST/, msg: () => tx('Some cases have the same value on every variable (or all zeros); correlation or cosine cannot be computed'), hint: 'Use a distance measure instead, or filter out these cases first.' },
  { re: /PU_REPDUP/, msg: () => tx('A subject has more than one record at the same time point'), hint: 'Make sure the “cluster (subject) variable” is the subject ID and the data are in long format (one row per person per time point).' },
  { re: /PU_NOPRED/, msg: () => tx('Specify at least one covariate') },
  { re: /PU_STEPPIN/, msg: () => tx('The probability to enter (PIN) cannot be greater than the probability to remove (POUT)') },
  { re: /PU_MIXEDGROUPS/, msg: () => tx('The cluster variable must have at least two groups, and fewer groups than cases'), hint: 'Random effects cannot be estimated when every case is its own group. For repeated measures data, first convert to long format with “Data → Restructure”.' },
  { re: /PU_SURVNEG/, msg: () => tx('The time variable cannot contain negative values') },
  { re: /PU_SURVNOEVENT/, msg: () => tx('No case experienced the event'), hint: 'Make sure the “value indicating the event” matches the coding of the status variable (e.g. 1 = event, 0 = censored).' },
  { re: /PU_CHARTNEEDY/, msg: () => tx('This statistic requires a Y axis (summary) variable'), hint: 'To plot counts or percentages, change the statistic to count or percentage.' },
  { re: /PU_AXISRANGE/, msg: () => tx('The axis maximum must be greater than the minimum'), hint: 'Change the axis range under “Appearance” in the chart settings, or leave it blank to let the app decide.' },
  { re: /PU_3DBIG/, msg: () => tx('A 3-D scatterplot can show at most 50,000 points'), hint: 'Filter the cases first, or check whether the weight variable multiplies the number of cases.' },
  { re: /PU_FEWDATA/, msg: () => tx('Not enough valid data to draw the chart'), hint: 'Check the filter condition and missing value settings.' },
  {
    re: /No observations remain|contains? (only|all) missing|0 (non-NA|rows)|dataset contains 0 rows|no non-missing/i,
    msg: () => tx('No cases left to analyze after excluding missing values'),
    hint: 'Check the filter condition and the missing value settings of each variable.',
  },
  {
    re: /not enough ['"x y]* ?observations|need at least \d+ observations|sample size must be|too few/i,
    msg: () => tx('The sample is too small for this analysis'),
    hint: 'Each group needs at least 2 valid cases.',
  },
  {
    re: /must have (at least )?(2|two)( or more)? levels|contrasts can be applied only to factors with 2 or more levels/i,
    msg: () => tx('The grouping variable (factor) must have at least two groups'),
    hint: 'Filtering or missing values may have left a factor with only one group.',
  },
  {
    re: /dependent variable.*must have (exactly )?2 levels|must have 2 levels/i,
    msg: () => tx('The dependent variable must have exactly two categories'),
    hint: 'The dependent variable of binary logistic regression can have only two categories.',
  },
  { re: /data are essentially constant|essentially constant|variance is zero|zero variance|standard deviation is zero/i, msg: () => tx('A variable has zero variance (all values are the same); cannot compute'), hint: 'Check whether all values of that variable are the same.' },
  { re: /singular|not positive definite|computationally singular|rank deficien/i, msg: () => tx('The data matrix is singular and cannot be solved'), hint: 'Some variables may be perfectly collinear (e.g. two variables are identical, or one is the sum of others); remove the redundant variables.' },
  { re: /ratio.*length|number of.*ratio|Ratio/i, msg: () => tx('The number of expected proportions must equal the number of categories'), hint: 'Enter the proportion of each category in category order, e.g. 1,1,2 for three categories.' },
  { re: /infinite or missing values|NA\/NaN\/Inf/i, msg: () => tx('The data contain values that cannot be computed (infinite or missing)'), hint: 'Check the data and missing value settings.' },
  { re: /evaluation nested too deeply|stack/i, msg: () => tx('The computation exceeds the resource limits of R in the browser'), hint: 'Reduce the number of variables and try again.' },
  { re: /at least (\d+) variables|requires at least/i, msg: () => tx('Not enough variables were entered'), hint: 'Add a few more variables.' },
];

export interface FriendlyError {
  message: string;
  hint?: string;
  original: string;
}

export function friendlyError(original: string): FriendlyError {
  for (const r of RULES) {
    const m = original.match(r.re);
    if (m) return { message: r.msg(m), hint: r.hint && tx(r.hint), original };
  }
  return {
    message: tx('The analysis could not be completed'),
    hint: tx('Check that the types, measurement levels and missing value settings of the variables meet the requirements of this analysis.'),
    original,
  };
}

const WARNINGS: [RegExp, string][] = [
  [/PU_WEIGHT_DIRECT/, 'The weight variable contains non-integer values: this analysis is computed directly by this app from the weights (same definition as SPSS: N is the sum of the weights). Only the main statistics are shown; the other dialog options (charts, post hoc tests, assumption checks, etc.) do not apply.'],
  [/PU_WEIGHT_ROUNDED/, 'The weight variable contains non-integer values. This analysis cannot use fractional weights directly, so each case\'s weight has been rounded to an integer (SPSS uses the fractional weights directly, so results may differ slightly).'],
  [/PU_WEIGHT_CELLS/, 'The weight variable contains non-integer values; the weighted counts of each cell (category combination) have been summed and then rounded, the same as the default in SPSS Crosstabs.'],
  [/PU_KM_MAXIT/, 'K-means did not converge within the maximum number of iterations (cluster centers are still moving); you can raise the maximum number of iterations.'],
  [/boundary \(singular\) fit|singular/i, 'The mixed model fit is singular (the variance of a random effect is estimated as 0); the model may be too complex.'],
  [/failed to converge|convergence code/i, 'The model did not converge and the results may be unreliable; try standardizing the continuous variables or simplifying the model.'],
  [/Quick-TRANSfer stage steps exceeded|did not converge in \d+ iterations/i, 'The K-means algorithm did not converge within the iteration limit and the clustering may be unstable; try a different number of clusters or standardize the variables first.'],
  [/ultra-Heywood/i, 'A Heywood case was detected (communality greater than 1); the factor solution may be improper. Interpret with caution or reduce the number of factors.'],
  [/Chi-squared approximation may be incorrect/i, 'Some cells have expected counts that are too small; the χ² approximation may be inaccurate.'],
  [/cannot compute exact p-value with ties/i, 'The data contain ties, so an exact p value cannot be computed; the normal approximation is used instead.'],
  [/fitted probabilities numerically 0 or 1/i, 'Complete separation occurred: some predictors predict the dependent variable almost perfectly, so the coefficient estimates are unreliable.'],
  [/did not converge/i, 'The algorithm did not converge; the results may be unreliable.'],
  [/Omega_h|omega/i, ''],
  [/Matrix was not positive definite|smoothing/i, 'The correlation matrix is not positive definite and has been smoothed.'],
];

export function friendlyWarning(w: string): string | null {
  for (const [re, zh] of WARNINGS) if (re.test(w)) return zh ? tx(zh) : null;
  return w;
}
