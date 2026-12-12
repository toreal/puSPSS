// 集群分析的分析定義。
import type { AnalysisDef } from '../types';
import { NUM, b, rValue, vars } from './common';
import { tx } from '../../i18n';

export const CLUSTER: AnalysisDef[] = [
  // ---------------------------------------------------------------- 集群分析
  {
    id: 'clusterKM',
    menu: 'Classify',
    title: 'K-Means Cluster Analysis',
    titleEn: 'K-Means Cluster',
    fn: 'kmeans',
    pkg: 'pu',
    rName: 'stats::kmeans',
    phase: 2,
    slots: [{ name: 'vars', label: 'Variables', multiple: true, ...NUM, hint: 'When the variables are measured in very different units, check “Standardize variables first”.' }],
    options: [
      { name: 'k', type: 'number', label: 'Number of clusters', default: 3, min: 2, max: 20, step: 1, group: 'Cluster' },
      b('standardize', 'Standardize variables first (z scores)', false, 'Cluster'),
      {
        name: 'init',
        type: 'choice',
        label: 'Initial cluster centers',
        default: 'spss',
        choices: [
          { value: 'spss', label: 'SPSS method (chosen in data order)' },
          { value: 'random', label: 'Multiple random starts, keep the best solution' },
        ],
        group: 'Cluster',
      },
      { name: 'maxit', type: 'number', label: 'Maximum iterations', default: 10, min: 1, max: 999, step: 1, group: 'Cluster', enabledIf: 'init=spss' },
      b('initial', 'Initial cluster centers', false, 'Statistics', 'init=spss'),
      b('history', 'Iteration history', false, 'Statistics', 'init=spss'),
      b('anova', 'ANOVA table', true, 'Statistics'),
      b('dist', 'Distances between cluster centers', false, 'Statistics'),
      b('plot', 'Cluster center profile plot', false, 'Plots'),
    ],
    syntax: (o) => {
      const k = Number(o.opts.k ?? 3);
      const spss = (o.opts.init ?? 'spss') === 'spss';
      return [
        `x <- na.omit(data[, ${rValue(vars(o, 'vars'))}, drop = FALSE])`,
        ...(o.opts.standardize === true ? ['x <- scale(x)'] : []),
        ...(spss
          ? [tx('# Initial centers are chosen the SPSS QUICK CLUSTER way (pu_kmeans_spss in this app\'s runtime.R),'), tx('# then iterated with Lloyd\'s algorithm; R has no built-in equivalent of that start, so random starts are shown here instead: ')]
          : []),
        'set.seed(20240101)',
        `km <- kmeans(x, centers = ${k}, nstart = 25, iter.max = 100)`,
        'km$centers; km$size',
      ].join('\n');
    },
    explain:
      'Divides the cases into the specified number of clusters so that cases within a cluster are similar to each other. “Final cluster centers” are each cluster\'s means on the variables and describe what each cluster is like. The ANOVA table only shows which variables separate the clusters best; it cannot be used as a hypothesis test. Click “Save cluster membership” to store the solution as a new variable for crosstabs or ANOVA. By default the initial cluster centers follow the SPSS method, so the solution depends on the order of the cases.',
  },
  {
    id: 'clusterH',
    menu: 'Classify',
    title: 'Hierarchical Cluster Analysis',
    titleEn: 'Hierarchical Cluster',
    fn: 'hclust',
    pkg: 'pu',
    rName: 'stats::hclust',
    phase: 2,
    slots: [{ name: 'vars', label: 'Variables', multiple: true, ...NUM, hint: 'At most 5,000 cases; when the variables are measured in very different units, check “Standardize variables first”.' }],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: 'Cluster method',
        default: 'average',
        choices: [
          { value: 'average', label: 'Between-groups linkage (average linkage)' },
          { value: 'ward', label: 'Ward\'s method' },
          { value: 'single', label: 'Nearest neighbor (single linkage)' },
          { value: 'complete', label: 'Furthest neighbor (complete linkage)' },
          { value: 'centroid', label: 'Centroid clustering' },
          { value: 'median', label: 'Median clustering' },
          { value: 'within', label: 'Within-groups linkage (at most 500 cases)' },
        ],
        group: 'Cluster',
      },
      {
        name: 'measure',
        type: 'choice',
        label: 'Distance measure',
        default: 'seuclid',
        choices: [
          { value: 'seuclid', label: 'Squared Euclidean distance' },
          { value: 'euclid', label: 'Euclidean distance' },
          { value: 'block', label: 'City-block (Manhattan) distance' },
          { value: 'chebychev', label: 'Chebychev distance' },
          { value: 'minkowski', label: 'Minkowski distance' },
          { value: 'pearson', label: 'Pearson correlation (similarity)' },
          { value: 'cosine', label: 'Cosine (similarity)' },
        ],
        group: 'Cluster',
      },
      { name: 'power', type: 'number', label: 'Minkowski power', default: 3, min: 1, max: 10, step: 1, group: 'Cluster', enabledIf: 'measure=minkowski' },
      { name: 'k', type: 'number', label: 'Number of clusters', default: 3, min: 2, max: 20, step: 1, group: 'Cluster' },
      b('standardize', 'Standardize variables first (z scores)', false, 'Cluster'),
      b('schedule', 'Agglomeration schedule', true, 'Statistics'),
      b('scheduleAll', 'List all stages (at most 1,000)', false, 'Statistics', 'schedule'),
      b('membership', 'Cluster membership table (at most 1,000 cases)', false, 'Statistics'),
      b('means', 'Cluster means', true, 'Statistics'),
      b('dendPlot', 'Dendrogram', true, 'Plots'),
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
      'Starts with every case as its own cluster and repeatedly merges the two most similar clusters. If the coefficient in the “Agglomeration schedule” jumps at some stage, that merge joined very different clusters; stop just before it and use that to decide the number of clusters. The dendrogram shows the same information.',
  },
];
