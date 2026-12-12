// 統計名詞解釋：結果表格裡的名詞可以點開，也集中列在「說明 → 統計名詞解釋」。
// name 與 def 都是英文鍵，顯示時再以 tx() 翻譯；match 是 jmv 表格裡的英文原文（欄標題、列標籤或表格標題）。
export interface GlossaryEntry {
  id: string;
  name: string;
  def: string;
  /** 表格裡出現這些原文時可以點開這則解釋 */
  match?: string[];
}

export const GLOSSARY: GlossaryEntry[] = [
  // ------------------------------------------------------------ 基本觀念
  {
    id: 'level',
    name: 'Measurement level',
    def: 'Nominal variables are categories without order (gender, region); ordinal variables are ordered categories (year level, rating); continuous variables are quantities (scores, hours). The measurement level decides which analyses and charts make sense.',
  },
  {
    id: 'h0',
    name: 'Null hypothesis (H₀)',
    def: 'The statement that there is no difference or no relationship in the population. A test asks how surprising the sample would be if this statement were true.',
  },
  {
    id: 'ha',
    name: 'Alternative hypothesis (Hₐ)',
    def: 'The statement you accept when the null hypothesis is rejected, for example “the two means differ”. A one-tailed alternative states a direction (greater or less); a two-tailed one does not.',
  },
  {
    id: 'alpha',
    name: 'Significance level (α)',
    def: 'The cut-off chosen before the analysis, usually .05. When the p value is below it, the result is called statistically significant. It is also the risk of rejecting a null hypothesis that is actually true.',
  },
  {
    id: 'p',
    name: 'p value',
    def: 'The probability of a result at least as extreme as the one observed, if the null hypothesis were true. A p value below .05 is conventionally called significant. It is not the probability that the null hypothesis is true, and it does not tell how large the effect is.',
    match: ['p', 'p-value'],
  },
  {
    id: 'df',
    name: 'Degrees of freedom (df)',
    def: 'The number of values that are free to vary when a statistic is computed; it depends on the sample size and the number of groups or predictors. Report it with the test statistic, for example t(118) = 2.31.',
    match: ['df', 'df1', 'df2'],
  },
  {
    id: 'stat',
    name: 'Test statistic',
    def: 'A number computed from the sample that measures how far the data are from what the null hypothesis predicts. The further it is from the value expected under the null hypothesis, the smaller the p value.',
    match: ['Statistic', 'statistic'],
  },
  {
    id: 'es',
    name: 'Effect size',
    def: 'How large a difference or relationship is, regardless of sample size. With a large sample even a tiny effect can be significant, so report the effect size together with the p value.',
    match: ['Effect Size'],
  },
  {
    id: 'ci',
    name: 'Confidence interval',
    def: 'A range of plausible values for the population value. With a 95% interval, about 95 of 100 intervals built this way would contain the true value. If the interval for a difference does not include 0, the difference is significant at the .05 level.',
    match: ['Lower', 'Upper'],
  },

  // ------------------------------------------------------------ 描述統計
  { id: 'n', name: 'N (number of cases)', def: 'The number of cases actually used in the calculation, after cases with missing values have been left out.', match: ['N'] },
  { id: 'mean', name: 'Mean (M)', def: 'The arithmetic average: the sum of the values divided by N. It is pulled towards extreme values.', match: ['Mean'] },
  { id: 'median', name: 'Median', def: 'The middle value when the data are sorted: half the cases are below it and half above. It is less affected by extreme values than the mean.', match: ['Median'] },
  {
    id: 'sd',
    name: 'Standard deviation (SD)',
    def: 'How far the values typically lie from the mean. In a normal distribution about 68% of the cases fall within 1 SD of the mean and about 95% within 2 SD.',
    match: ['SD', 'Standard deviation'],
  },
  {
    id: 'se',
    name: 'Standard error (SE)',
    def: 'How much a statistic (a mean, a difference, a coefficient) would vary from sample to sample. A smaller standard error means a more precise estimate; it shrinks as the sample grows.',
    match: ['SE', 'SE difference', 'Std. error mean'],
  },
  { id: 'skew', name: 'Skewness', def: 'Asymmetry of a distribution. 0 means symmetric; a positive value means a longer tail on the right, a negative value a longer tail on the left.', match: ['Skewness'] },
  { id: 'kurt', name: 'Kurtosis', def: 'How heavy the tails of a distribution are compared with a normal distribution, for which the value shown here is 0. Positive values mean heavier tails and more extreme values.', match: ['Kurtosis'] },
  {
    id: 'sw',
    name: 'Shapiro-Wilk test (W)',
    def: 'Tests whether the data follow a normal distribution. A p value below .05 means they deviate significantly from normality. With large samples even trivial deviations become significant, so also look at a Q-Q plot.',
    match: ['W', 'Shapiro-Wilk W', 'Shapiro-Wilk p', 'Normality Test (Shapiro-Wilk)'],
  },

  // ------------------------------------------------------------ 平均數比較
  { id: 'md', name: 'Mean difference', def: 'The difference between the two means being compared (first minus second, or sample mean minus test value). Its sign shows which one is larger.', match: ['Mean difference'] },
  {
    id: 't',
    name: "Student's t",
    def: 'The t statistic: the mean difference divided by its standard error. For two independent groups it assumes that both groups have the same variance.',
    match: ["Student's t", 't'],
  },
  {
    id: 'welch',
    name: "Welch's test",
    def: 'A version of the t test or F test that does not assume equal variances; its degrees of freedom are usually not whole numbers. Use it when Levene\'s test is significant.',
    match: ["Welch's t", "Welch's"],
  },
  {
    id: 'levene',
    name: "Levene's test",
    def: 'Tests whether the groups have equal variances. A p value below .05 means the variances differ, so the Welch version of the test should be read.',
    match: ["Homogeneity of Variances Test (Levene's)", "Levene's"],
  },
  { id: 'd', name: "Cohen's d", def: 'The mean difference expressed in standard deviation units. Rule of thumb: 0.2 small, 0.5 medium, 0.8 large.', match: ["Cohen's d"] },
  {
    id: 'mann',
    name: 'Mann-Whitney U',
    def: 'A non-parametric alternative to the independent-samples t test that compares ranks instead of means. Use it for ordinal data or clearly non-normal data.',
    match: ['Mann-Whitney U'],
  },
  {
    id: 'wilcoxon',
    name: 'Wilcoxon signed-rank test (W)',
    def: 'A non-parametric alternative to the one-sample and paired-samples t tests, based on the ranks of the differences.',
    match: ['Wilcoxon W'],
  },
  {
    id: 'f',
    name: 'F statistic',
    def: 'The ratio of the variance between groups to the variance within groups (in regression: explained to unexplained variance). An F near 1 means no effect; the larger the F, the smaller the p value.',
    match: ['F', "Fisher's"],
  },
  { id: 'ss', name: 'Sum of squares', def: 'The amount of variation attributed to a source. ANOVA splits the total variation into a part for each effect and a residual part.', match: ['Sum of Squares'] },
  { id: 'ms', name: 'Mean square', def: 'A sum of squares divided by its degrees of freedom. F is the mean square of an effect divided by the residual mean square.', match: ['Mean Square'] },
  { id: 'eta', name: 'Eta squared (η², partial η²)', def: 'The proportion of variance explained by an effect. Rule of thumb: .01 small, .06 medium, .14 large.', match: ['η²', 'η²p'] },
  {
    id: 'posthoc',
    name: 'Post hoc tests',
    def: 'Pairwise comparisons run after a significant F test to find out which groups differ, with the p values adjusted because several comparisons are made at once.',
  },

  // ------------------------------------------------------------ 相關與迴歸
  {
    id: 'r',
    name: "Pearson's r",
    def: 'The strength and direction of the linear relationship between two continuous variables, from −1 to 1. Rule of thumb for the absolute value: .1 weak, .3 moderate, .5 strong.',
    match: ["Pearson's r"],
  },
  {
    id: 'rho',
    name: 'Rank correlation (Spearman, Kendall)',
    def: 'A correlation computed from ranks instead of the raw values. Suitable for ordinal data, or when the relationship is consistently increasing or decreasing but not a straight line.',
    match: ["Spearman's rho", "Kendall's Tau B"],
  },
  { id: 'bigr', name: 'R (multiple correlation)', def: 'The correlation between the observed values of the dependent variable and the values predicted by the regression model.', match: ['R'] },
  { id: 'r2', name: 'R²', def: 'The proportion of the variance in the dependent variable that the model explains, from 0 to 1.', match: ['R²'] },
  { id: 'r2adj', name: 'Adjusted R²', def: 'R² corrected for the number of predictors. Use it to compare models that have different numbers of predictors.', match: ['Adjusted R²'] },
  {
    id: 'b',
    name: 'Regression coefficient (B)',
    def: 'The expected change in the dependent variable when the predictor increases by one unit and the other predictors stay the same. The intercept is the predicted value when every predictor is 0.',
    match: ['Estimate'],
  },
  {
    id: 'beta',
    name: 'Standardized coefficient (β)',
    def: 'The regression coefficient when all variables are expressed in standard deviation units, so that predictors measured on different scales can be compared.',
    match: ['Stand. Estimate'],
  },
  {
    id: 'vif',
    name: 'VIF and tolerance',
    def: 'They show how much a predictor overlaps with the other predictors (tolerance = 1 ÷ VIF). A VIF above 5 deserves attention; above 10 indicates severe multicollinearity, which makes the coefficients unstable.',
    match: ['VIF', 'Tolerance'],
  },
  {
    id: 'dw',
    name: 'Durbin-Watson statistic',
    def: 'Checks whether the regression residuals are correlated with their neighbours. Values near 2 mean no autocorrelation; values below 1.5 or above 2.5 are a warning sign.',
    match: ['DW Statistic'],
  },

  // ------------------------------------------------------------ 類別資料與量表
  {
    id: 'chisq',
    name: 'Chi-square (χ²)',
    def: 'Measures how far the observed counts are from the counts expected if the two variables were unrelated. The larger the value, the smaller the p value.',
    match: ['χ²'],
  },
  { id: 'expected', name: 'Expected count', def: 'The count a cell would have if the two variables were unrelated: row total × column total ÷ N. The χ² test is reliable when no more than 20% of the cells have an expected count below 5.', match: ['Expected'] },
  {
    id: 'fisher',
    name: "Fisher's exact test",
    def: 'An exact test of association that does not rely on large samples. Use it for a 2×2 table when expected counts are below 5.',
    match: ["Fisher's exact test"],
  },
  { id: 'cramer', name: "Phi and Cramér's V", def: 'The strength of the association between two categorical variables, from 0 to 1. Rule of thumb: .1 small, .3 medium, .5 large.', match: ["Cramer's V", 'Phi-coefficient'] },
  {
    id: 'cronbach',
    name: "Cronbach's α",
    def: 'The internal consistency of a scale: whether its items measure the same thing. A value of .70 or above is usually considered acceptable and .80 or above good.',
    match: ["Cronbach's α"],
  },
];

export const GLOSSARY_BY_ID: Record<string, GlossaryEntry> = Object.fromEntries(GLOSSARY.map((g) => [g.id, g]));

const BY_TEXT = new Map<string, string>();
for (const g of GLOSSARY) for (const m of g.match ?? []) BY_TEXT.set(m, g.id);

/** 表格裡的英文原文對應到哪一則名詞解釋；superTitle 是上層標題（信賴區間的上下限靠它辨識） */
export function termId(raw: string | null | undefined, superTitle?: string | null): string | undefined {
  if (!raw) return undefined;
  if (raw === 'Lower' || raw === 'Upper') return superTitle && /Confidence Interval/.test(superTitle) ? 'ci' : undefined;
  if (/Confidence Interval$/.test(raw)) return 'ci';
  return BY_TEXT.get(raw);
}
