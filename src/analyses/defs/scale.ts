// 量表、因素分析、類別資料與無母數檢定的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { FAC, NUM, N_FACTOR, ROTATIONS, b, blockSlots, buildLogistic, ciWidth, defaultBuild, need, q, vars } from './common';

export const SCALE: AnalysisDef[] = [
  // -------------------------------------------------------------- 量表與因素
  {
    id: 'reliability',
    menu: '量表與因素',
    title: '信度分析',
    titleEn: 'Reliability Analysis',
    fn: 'reliability',
    phase: 2,
    slots: [
      { name: 'vars', label: '題項', multiple: true, ...NUM, min: 2 },
      { name: 'revItems', label: '反向題（需同時在題項中）', multiple: true, ...NUM, optional: true },
    ],
    options: [
      b('alphaScale', "Cronbach's α", true, '量表統計量'),
      b('omegaScale', "McDonald's ω", true, '量表統計量'),
      b('meanScale', '平均數', false, '量表統計量'),
      b('sdScale', '標準差', false, '量表統計量'),
      b('alphaItems', '刪除該題後的 α', true, '項目統計量'),
      b('omegaItems', '刪除該題後的 ω', false, '項目統計量'),
      b('itemRestCor', '項目與其餘總分相關', true, '項目統計量'),
      b('meanItems', '平均數', false, '項目統計量'),
      b('sdItems', '標準差', false, '項目統計量'),
    ],
    build(o) {
      const items = vars(o, 'vars');
      const rev = vars(o, 'revItems').filter((v) => items.includes(v));
      const built = defaultBuild(this, o, {}, ['revItems']);
      if (built.kind === 'jmv' && rev.length) built.req.args.revItems = rev;
      return built;
    },
    explain:
      "Cronbach's α 衡量量表的內部一致性，一般以 .70 以上為可接受。「刪除該題後的 α」若明顯高於整體 α，表示該題與其他題目不一致，可考慮刪除或檢查是否為反向題。",
  },
  {
    id: 'efa',
    menu: '量表與因素',
    title: '探索性因素分析',
    titleEn: 'Exploratory Factor Analysis',
    fn: 'efa',
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, min: 3 }],
    options: [
      {
        name: 'extraction',
        type: 'choice',
        label: '萃取方法',
        default: 'pa',
        choices: [
          { value: 'pa', label: '主軸因素法 Principal axis' },
          { value: 'minres', label: '最小殘差法 Minimum residual' },
          { value: 'ml', label: '最大概似法 Maximum likelihood' },
        ],
        group: '方法',
      },
      { name: 'rotation', type: 'choice', label: '轉軸方法', default: 'varimax', choices: ROTATIONS, group: '方法' },
      { name: 'nFactorMethod', type: 'choice', label: '因素個數', default: 'eigen', choices: N_FACTOR, group: '因素個數' },
      { name: 'minEigen', type: 'number', label: '特徵值門檻', default: 1, min: 0, step: 0.1, group: '因素個數', enabledIf: 'nFactorMethod=eigen' },
      { name: 'nFactors', type: 'number', label: '指定因素個數', default: 1, min: 1, step: 1, group: '因素個數', enabledIf: 'nFactorMethod=fixed' },
      { name: 'hideLoadings', type: 'number', label: '隱藏低於此值的負荷量', default: 0.3, min: 0, max: 1, step: 0.05, group: '顯示' },
      b('sortLoadings', '依負荷量大小排序', false, '顯示'),
      b('factorSummary', '解釋變異量', true, '附加統計量'),
      b('eigen', '初始特徵值', false, '附加統計量'),
      b('factorCor', '因素間相關', false, '附加統計量'),
      b('modelFit', '模型適配指標', false, '附加統計量'),
      b('kmo', 'KMO 取樣適切性', true, '假設檢查'),
      b('bartlett', 'Bartlett 球形檢定', true, '假設檢查'),
      b('screePlot', '陡坡圖', false, '圖表'),
    ],
    explain:
      'KMO 大於 .60 且 Bartlett 球形檢定顯著，表示資料適合進行因素分析。因素負荷量的絕對值愈大，表示題項與該因素的關係愈強；獨特性 (uniqueness) 等於 1 減去共同性。',
  },
  {
    id: 'pca',
    menu: '量表與因素',
    title: '主成分分析',
    titleEn: 'Principal Component Analysis',
    fn: 'pca',
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, min: 3 }],
    options: [
      { name: 'rotation', type: 'choice', label: '轉軸方法', default: 'varimax', choices: ROTATIONS, group: '方法' },
      { name: 'nFactorMethod', type: 'choice', label: '成分個數', default: 'eigen', choices: N_FACTOR, group: '成分個數' },
      { name: 'minEigen', type: 'number', label: '特徵值門檻', default: 1, min: 0, step: 0.1, group: '成分個數', enabledIf: 'nFactorMethod=eigen' },
      { name: 'nFactors', type: 'number', label: '指定成分個數', default: 1, min: 1, step: 1, group: '成分個數', enabledIf: 'nFactorMethod=fixed' },
      { name: 'hideLoadings', type: 'number', label: '隱藏低於此值的負荷量', default: 0.3, min: 0, max: 1, step: 0.05, group: '顯示' },
      b('sortLoadings', '依負荷量大小排序', false, '顯示'),
      b('factorSummary', '解釋變異量', true, '附加統計量'),
      b('eigen', '初始特徵值', false, '附加統計量'),
      b('factorCor', '成分間相關', false, '附加統計量'),
      b('kmo', 'KMO 取樣適切性', true, '假設檢查'),
      b('bartlett', 'Bartlett 球形檢定', true, '假設檢查'),
      b('screePlot', '陡坡圖', false, '圖表'),
    ],
    explain: '主成分分析把多個相關的變數濃縮成少數幾個成分。通常保留特徵值大於 1 的成分，或參考陡坡圖的轉折點。',
  },

  // ---------------------------------------------------------------- 類別資料
  {
    id: 'propTestN',
    menu: '類別資料',
    title: '卡方適合度檢定',
    titleEn: 'χ² Goodness of Fit',
    fn: 'propTestN',
    phase: 1,
    slots: [{ name: 'var', label: '變數', multiple: false, ...FAC }],
    options: [
      b('expected', '期望次數', true, '附加統計量'),
      {
        name: 'ratio',
        type: 'text',
        label: '期望比例（依類別順序，以逗號分隔；留白表示各類別相等）',
        default: '',
        placeholder: '例如 1,1,2',
        group: '期望比例',
      },
    ],
    build(o) {
      const v = vars(o, 'var');
      const bad = need(v.length === 1, '請指定「變數」');
      if (bad) return bad;
      const args: Record<string, unknown> = { var: v[0], expected: o.opts.expected ?? true };
      const txt = String(o.opts.ratio ?? '').trim();
      if (txt) {
        const nums = txt.split(/[,，\s]+/).filter(Boolean).map(Number);
        if (nums.some((x) => !Number.isFinite(x) || x <= 0)) return { kind: 'incomplete', message: '期望比例必須是以逗號分隔的正數，例如 1,1,2' };
        args.ratio = nums;
      }
      return { kind: 'jmv', req: { fn: 'propTestN', args, roles: { [v[0]]: 'factor' } } };
    },
    explain: '檢定一個類別變數的觀察次數分配是否符合期望比例。',
  },
  {
    id: 'contTables',
    menu: '類別資料',
    title: '卡方獨立性檢定',
    titleEn: 'χ² Test of Association',
    fn: 'contTables',
    phase: 1,
    slots: [
      { name: 'rows', label: '列變數', multiple: false, ...FAC },
      { name: 'cols', label: '欄變數', multiple: false, ...FAC },
      { name: 'layers', label: '分層變數', multiple: true, ...FAC, optional: true },
    ],
    options: [
      b('chiSq', 'χ² 檢定', true, '檢定'),
      b('chiSqCorr', 'χ² 連續性校正 (Yates)', false, '檢定'),
      b('likeRat', '概似比檢定', false, '檢定'),
      b('fisher', 'Fisher 精確檢定', false, '檢定'),
      b('phiCra', "Phi 與 Cramér's V", true, '關聯強度'),
      b('contCoef', '列聯係數', false, '關聯強度'),
      b('obs', '觀察次數', true, '儲存格'),
      b('exp', '期望次數', false, '儲存格'),
      b('pcRow', '列百分比', false, '儲存格'),
      b('pcCol', '欄百分比', false, '儲存格'),
      b('pcTot', '總百分比', false, '儲存格'),
      b('barplot', '長條圖', false, '圖表'),
    ],
    explain:
      "檢定兩個類別變數是否有關聯。有超過 20% 的儲存格期望次數小於 5 時，χ² 檢定不可靠，2×2 表可改用 Fisher 精確檢定。Cramér's V 表示關聯強度，介於 0 與 1 之間。",
  },


  // ------------------------------------------------------------ 無母數與其他
  {
    id: 'anovaNP',
    menu: '變異數分析',
    title: 'Kruskal-Wallis 檢定',
    titleEn: 'Kruskal-Wallis (One-Way ANOVA, Non-parametric)',
    fn: 'anovaNP',
    phase: 2,
    slots: [
      { name: 'deps', label: '依變數', multiple: true, ...NUM },
      { name: 'group', label: '分組變數', multiple: false, ...FAC },
    ],
    options: [
      b('es', '效果量 ε²', true, '附加統計量'),
      b('pairs', '成對比較 (DSCF)', false, '事後比較'),
      b('pairsDunn', '成對比較 (Dunn)', false, '事後比較'),
    ],
    explain: '依變數不符合常態或為次序尺度時，用來比較三組以上的分配是否相同，是單因子變異數分析的無母數替代方法。',
  },
  {
    id: 'anovaRMNP',
    menu: '變異數分析',
    title: 'Friedman 檢定',
    titleEn: 'Friedman (Repeated Measures, Non-parametric)',
    fn: 'anovaRMNP',
    phase: 2,
    slots: [{ name: 'measures', label: '重複量數', multiple: true, ...NUM, min: 2 }],
    options: [b('pairs', '成對比較 (Durbin-Conover)', false, '事後比較'), b('desc', '描述統計', true, '附加統計量'), b('plots', '描述統計圖', false, '圖表')],
    explain: '同一批受試者有三次以上測量、資料不符合常態或為次序尺度時使用，是重複量數變異數分析的無母數替代方法。',
  },
  {
    id: 'corrPart',
    menu: '相關與迴歸',
    title: '偏相關（淨相關）',
    titleEn: 'Partial Correlation',
    fn: 'corrPart',
    phase: 2,
    slots: [
      { name: 'vars', label: '變數', multiple: true, ...NUM, min: 2 },
      { name: 'controls', label: '控制變數', multiple: true, ...NUM },
    ],
    options: [
      b('pearson', 'Pearson', true, '相關係數'),
      b('spearman', 'Spearman', false, '相關係數'),
      b('kendall', "Kendall's tau-b", false, '相關係數'),
      {
        name: 'type',
        type: 'choice',
        label: '類型',
        default: 'part',
        choices: [
          { value: 'part', label: '偏相關 Partial' },
          { value: 'semi', label: '部分相關 Semipartial' },
        ],
        group: '相關係數',
      },
      b('sig', '顯著性 p 值', true, '附加統計量'),
      b('flag', '標示顯著的相關', true, '附加統計量'),
      b('n', '樣本數 N', true, '附加統計量'),
    ],
    explain: '偏相關是排除控制變數的影響之後，兩個變數之間的相關。若偏相關明顯小於原本的相關，表示原本的關係有一部分來自控制變數。',
  },
  {
    id: 'logRegMulti',
    menu: '相關與迴歸',
    title: '多項式邏輯斯迴歸',
    titleEn: 'Multinomial Logistic Regression',
    fn: 'logRegMulti',
    phase: 2,
    slots: [{ name: 'dep', label: '依變數（三個以上類別）', multiple: false, accepts: ['nominal', 'ordinal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', '離差 Deviance', true, '模型適配'),
      b('aic', 'AIC', true, '模型適配'),
      b('bic', 'BIC', false, '模型適配'),
      b('modelTest', '整體模型 χ² 檢定', true, '模型適配'),
      { name: 'pseudoR2', type: 'multi', label: '擬 R²', default: ['r2mf', 'r2cs', 'r2n'], choices: [{ value: 'r2mf', label: 'McFadden' }, { value: 'r2cs', label: 'Cox & Snell' }, { value: 'r2n', label: 'Nagelkerke' }], group: '模型適配' },
      b('omni', '各自變數的概似比檢定', false, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      b('OR', '勝算比 Odds ratio', true, '係數'),
      b('ciOR', '勝算比的信賴區間', false, '係數', 'OR'),
    ],
    build(o) {
      return buildLogistic(this, o, 'logRegMulti');
    },
    explain: '依變數為三個以上無順序的類別時使用。每一組係數表示該類別相對於參照類別的對數勝算。',
  },
  {
    id: 'logRegOrd',
    menu: '相關與迴歸',
    title: '次序邏輯斯迴歸',
    titleEn: 'Ordinal Logistic Regression',
    fn: 'logRegOrd',
    phase: 2,
    slots: [{ name: 'dep', label: '依變數（有順序的類別）', multiple: false, accepts: ['ordinal', 'nominal'], role: 'factor' }, ...blockSlots],
    options: [
      b('dev', '離差 Deviance', true, '模型適配'),
      b('aic', 'AIC', true, '模型適配'),
      b('bic', 'BIC', false, '模型適配'),
      b('modelTest', '整體模型 χ² 檢定', true, '模型適配'),
      { name: 'pseudoR2', type: 'multi', label: '擬 R²', default: ['r2mf', 'r2cs', 'r2n'], choices: [{ value: 'r2mf', label: 'McFadden' }, { value: 'r2cs', label: 'Cox & Snell' }, { value: 'r2n', label: 'Nagelkerke' }], group: '模型適配' },
      b('omni', '各自變數的概似比檢定', false, '係數'),
      b('thres', '門檻值 Thresholds', false, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      b('OR', '勝算比 Odds ratio', true, '係數'),
      b('ciOR', '勝算比的信賴區間', false, '係數', 'OR'),
    ],
    build(o) {
      return buildLogistic(this, o, 'logRegOrd');
    },
    explain: '依變數為有順序的類別（例如低、中、高）時使用。類別的順序依數值代碼由小到大。',
  },
  {
    id: 'mancova',
    menu: '變異數分析',
    title: '多變量變異數分析',
    titleEn: 'MANOVA / MANCOVA',
    fn: 'mancova',
    phase: 2,
    slots: [
      { name: 'deps', label: '依變數', multiple: true, ...NUM, min: 2 },
      { name: 'factors', label: '固定因子', multiple: true, ...FAC },
      { name: 'covs', label: '共變數', multiple: true, ...NUM, optional: true },
    ],
    options: [
      {
        name: 'multivar',
        type: 'multi',
        label: '多變量統計量',
        default: ['pillai', 'wilks', 'hotel', 'roy'],
        choices: [
          { value: 'pillai', label: "Pillai's Trace" },
          { value: 'wilks', label: "Wilks' Lambda" },
          { value: 'hotel', label: "Hotelling's Trace" },
          { value: 'roy', label: "Roy's Largest Root" },
        ],
        group: '檢定',
      },
      b('boxM', "Box's M 共變異數矩陣同質性檢定", false, '假設檢查'),
      b('shapiro', '多變量常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qqPlot', '多變量 Q-Q 圖', false, '假設檢查'),
    ],
    explain: '同時檢驗因子對多個依變數的影響。多變量檢定顯著後，再看各依變數的單變量檢定。',
  },
  {
    id: 'cfa',
    menu: '量表與因素',
    title: '驗證性因素分析',
    titleEn: 'Confirmatory Factor Analysis',
    fn: 'cfa',
    phase: 2,
    slots: [
      { name: 'f1', label: '因素 1 的題項', multiple: true, ...NUM, min: 2 },
      { name: 'f2', label: '因素 2 的題項', multiple: true, ...NUM, optional: true },
      { name: 'f3', label: '因素 3 的題項', multiple: true, ...NUM, optional: true },
      { name: 'f4', label: '因素 4 的題項', multiple: true, ...NUM, optional: true },
    ],
    options: [
      { name: 'label1', type: 'text', label: '因素 1 名稱', default: '因素 1', group: '因素名稱' },
      { name: 'label2', type: 'text', label: '因素 2 名稱', default: '因素 2', group: '因素名稱' },
      { name: 'label3', type: 'text', label: '因素 3 名稱', default: '因素 3', group: '因素名稱' },
      { name: 'label4', type: 'text', label: '因素 4 名稱', default: '因素 4', group: '因素名稱' },
      b('estTest', '估計值的顯著性檢定', true, '估計值'),
      b('stdEst', '標準化估計值', true, '估計值'),
      b('ci', '信賴區間', false, '估計值'),
      b('factCovEst', '因素間共變數', true, '估計值'),
      b('modelTest', '模型 χ² 檢定', true, '模型適配'),
      {
        name: 'fitMeasures',
        type: 'multi',
        label: '適配指標',
        default: ['cfi', 'tli', 'srmr', 'rmsea'],
        choices: [
          { value: 'cfi', label: 'CFI' },
          { value: 'tli', label: 'TLI' },
          { value: 'srmr', label: 'SRMR' },
          { value: 'rmsea', label: 'RMSEA' },
          { value: 'aic', label: 'AIC' },
          { value: 'bic', label: 'BIC' },
        ],
        group: '模型適配',
      },
      b('mi', '修正指標 Modification indices', false, '附加輸出'),
      b('corRes', '殘差相關矩陣', false, '附加輸出'),
    ],
    build(o) {
      const factors: { label: string; vars: string[] }[] = [];
      const roles: Record<string, Role> = {};
      for (const k of [1, 2, 3, 4]) {
        const vs = vars(o, `f${k}`);
        if (!vs.length) continue;
        if (vs.length < 2) return { kind: 'incomplete', message: `「因素 ${k} 的題項」至少需要 2 個變數` };
        vs.forEach((v) => (roles[v] = 'numeric'));
        factors.push({ label: String(o.opts[`label${k}`] ?? `因素 ${k}`).trim() || `因素 ${k}`, vars: vs });
      }
      if (!factors.length) return { kind: 'incomplete', message: '請指定「因素 1 的題項」' };
      const all = factors.flatMap((f) => f.vars);
      if (new Set(all).size !== all.length) return { kind: 'incomplete', message: '同一個題項不能同時屬於兩個因素' };
      const args: Record<string, unknown> = { factors, resCov: null };
      for (const od of this.options) if (!od.name.startsWith('label')) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'cfa', args, roles } };
    },
    explain: '檢驗題項是否符合事先設定的因素結構。一般以 CFI、TLI 大於 .90（或 .95）、RMSEA 小於 .08（或 .06）、SRMR 小於 .08 作為適配良好的參考標準。',
  },
  {
    id: 'propTest2',
    menu: '類別資料',
    title: '二項式檢定',
    titleEn: 'Binomial Test',
    fn: 'propTest2',
    phase: 2,
    slots: [{ name: 'vars', label: '變數（兩個類別）', multiple: true, ...FAC }],
    options: [
      { name: 'testValue', type: 'number', label: '檢定比例', default: 0.5, min: 0.01, max: 0.99, step: 0.05, group: '假設' },
      {
        name: 'hypothesis',
        type: 'choice',
        label: '對立假設',
        default: 'notequal',
        choices: [
          { value: 'notequal', label: '≠ 檢定比例（雙尾）' },
          { value: 'greater', label: '> 檢定比例' },
          { value: 'less', label: '< 檢定比例' },
        ],
        group: '假設',
      },
      b('ci', '信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
    ],
    explain: '檢定某個類別所占的比例是否等於指定的比例。表格會分別列出每個類別的檢定結果。',
  },
  {
    id: 'contTablesPaired',
    menu: '類別資料',
    title: 'McNemar 檢定',
    titleEn: 'McNemar Test (Paired Samples)',
    fn: 'contTablesPaired',
    phase: 2,
    slots: [
      { name: 'rows', label: '第一次測量（列）', multiple: false, ...FAC },
      { name: 'cols', label: '第二次測量（欄）', multiple: false, ...FAC },
    ],
    options: [
      b('chiSq', 'McNemar χ²', true, '檢定'),
      b('chiSqCorr', 'χ² 連續性校正', false, '檢定'),
      b('exact', '精確檢定（二項分配；SPSS 的 McNemar 檢定）', true, '檢定'),
      b('pcRow', '列百分比', false, '儲存格'),
      b('pcCol', '欄百分比', false, '儲存格'),
    ],
    build(o) {
      const built = defaultBuild(this, o, {}, ['exact']);
      if (built.kind === 'jmv' && o.opts.exact !== false) built.req.extra = [{ fn: 'mcnemar_exact', args: { rows: vars(o, 'rows')[0], cols: vars(o, 'cols')[0] } }];
      return built;
    },
    syntaxExtra: (o) =>
      o.opts.exact !== false ? `local({ t <- table(data[[${q(vars(o, 'rows')[0])}]], data[[${q(vars(o, 'cols')[0])}]]); binom.test(t[1, 2], t[1, 2] + t[2, 1]) })  # 精確檢定` : '',
    explain: '同一批受試者在兩個二分類變數上的比例是否改變，例如前測與後測的通過率。兩個變數必須有相同的類別。',
  },
  {
    id: 'logLinear',
    menu: '類別資料',
    title: '對數線性模型',
    titleEn: 'Log-Linear Regression',
    fn: 'logLinear',
    phase: 2,
    slots: [
      { name: 'factors', label: '因子', multiple: true, ...FAC, min: 2 },
      { name: 'counts', label: '次數變數（資料已彙總時）', multiple: false, ...NUM, optional: true },
    ],
    options: [
      b('interactions', '包含所有二因子交互作用', true, '模型'),
      b('dev', '離差 Deviance', true, '模型適配'),
      b('aic', 'AIC', true, '模型適配'),
      b('modelTest', '整體模型 χ² 檢定', true, '模型適配'),
      b('omni', '各項的概似比檢定', true, '係數'),
      b('ci', '係數的信賴區間', false, '係數'),
      b('RR', '比率比 Rate ratio', false, '係數'),
    ],
    build(o) {
      const factors = vars(o, 'factors');
      const counts = vars(o, 'counts');
      const bad = need(factors.length >= 2, '「因子」至少需要 2 個變數');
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
    explain: '分析多個類別變數之間的關聯。交互作用項顯著表示這兩個變數有關聯。',
  },
];
