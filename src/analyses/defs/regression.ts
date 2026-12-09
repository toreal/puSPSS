// 相關與迴歸的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { NUM, b, blockSlots, blocks, ciWidth, need, vars } from './common';

export const REGRESSION: AnalysisDef[] = [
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
];
