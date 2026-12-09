// 集群分析的分析定義。
import type { AnalysisDef } from '../types';
import { NUM, b, rValue, vars } from './common';

export const CLUSTER: AnalysisDef[] = [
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
];
