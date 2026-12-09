// 圖表的分析定義。
import type { ChartSpec } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { ALL, FAC, NUM, b, chartText, need, vars } from './common';

export const CHARTS: AnalysisDef[] = [
  // -------------------------------------------------------------------- 圖表
  {
    id: 'chartBuilder',
    menu: '圖表',
    title: '圖表建立器',
    titleEn: 'Chart Builder',
    fn: null,
    phase: 2,
    slots: [
      { name: 'x', label: 'X 軸變數', multiple: false, accepts: ALL, role: 'auto', optional: true, hint: '長條圖、折線圖、圓餅圖放類別變數；散佈圖與直方圖放連續變數；盒鬚圖放分組變數（可不放）。' },
      { name: 'y', label: 'Y 軸變數', multiple: false, ...NUM, optional: true, hint: '長條圖與折線圖：要計算平均數等統計量的變數（顯示次數時不用放）。' },
      { name: 'group', label: '分組（圖例）', multiple: false, ...FAC, optional: true },
      { name: 'panel', label: '面板（分成多個小圖）', multiple: false, ...FAC, optional: true },
    ],
    options: [
      {
        name: 'type',
        type: 'choice',
        label: '圖表類型',
        default: 'barx',
        choices: [
          { value: 'barx', label: '長條圖' },
          { value: 'line', label: '折線圖' },
          { value: 'area', label: '面積圖' },
          { value: 'pie', label: '圓餅圖' },
          { value: 'scatter', label: '散佈圖' },
          { value: 'hist', label: '直方圖' },
          { value: 'box', label: '盒鬚圖' },
        ],
        group: '圖表類型',
      },
      {
        name: 'stat',
        type: 'choice',
        label: '統計量（長條圖、折線圖、面積圖）',
        default: 'count',
        choices: [
          { value: 'count', label: '次數' },
          { value: 'percent', label: '百分比' },
          { value: 'mean', label: 'Y 的平均數' },
          { value: 'median', label: 'Y 的中位數' },
          { value: 'sum', label: 'Y 的總和' },
        ],
        group: '選項',
      },
      {
        name: 'position',
        type: 'choice',
        label: '有分組時長條的排列',
        default: 'dodge',
        choices: [
          { value: 'dodge', label: '並排（集群長條圖）' },
          { value: 'stack', label: '堆疊' },
          { value: 'fill', label: '堆疊成 100%' },
        ],
        group: '選項',
        enabledIf: 'type=barx',
      },
      {
        name: 'error',
        type: 'choice',
        label: '平均數的誤差線',
        default: 'none',
        choices: [
          { value: 'none', label: '不顯示' },
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
        ],
        group: '選項',
        enabledIf: 'stat=mean',
      },
      b('regline', '散佈圖加上迴歸線', false, '選項', 'type=scatter'),
      b('density', '直方圖疊加密度曲線', false, '選項', 'type=hist'),
    ],
    build(o) {
      const type = String(o.opts.type ?? 'barx') as ChartSpec['kind'];
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0], panel = vars(o, 'panel')[0];
      const stat = String(o.opts.stat ?? 'count') as ChartSpec['stat'];
      const needsY = stat !== 'count' && stat !== 'percent';
      const base = { ...chartText(o), panel };
      if (type === 'barx' || type === 'line' || type === 'area') {
        const bad = need(!!x, '請指定「X 軸變數」（類別變數）') ?? need(!needsY || !!y, '請指定「Y 軸變數」，或把統計量改為次數或百分比');
        return bad ?? { kind: 'chart', spec: { ...base, kind: type, x, y: needsY ? y : undefined, group, stat, position: o.opts.position as ChartSpec['position'], error: o.opts.error as ChartSpec['error'] } };
      }
      if (type === 'pie') return need(!!x, '請指定「X 軸變數」（類別變數）') ?? { kind: 'chart', spec: { ...base, kind: 'pie', x } };
      if (type === 'scatter') {
        return need(!!x && !!y, '散佈圖需要「X 軸變數」與「Y 軸變數」') ?? { kind: 'chart', spec: { ...base, kind: 'scatter', x, y, group, regline: o.opts.regline === true } };
      }
      if (type === 'hist') return need(!!x, '請指定「X 軸變數」（連續變數）') ?? { kind: 'chart', spec: { ...base, kind: 'hist', x, group, density: o.opts.density === true } };
      return need(!!y, '盒鬚圖需要「Y 軸變數」') ?? { kind: 'chart', spec: { ...base, kind: 'box', y, group: x } };
    },
    explain: '在圖庫選圖表類型，再把左側的變數拖曳到畫布上的 X 軸、Y 軸、分組與面板（也可以先選取變數再按放置區的 ➜）。分組預設以不同的灰階、線型或符號區分，印成黑白仍可辨識；要彩色、調整字級或座標軸刻度，請到下方的「外觀」。面板會依類別分成多個小圖。',
  },
  {
    id: 'chartHist',
    menu: '圖表',
    title: '直方圖',
    titleEn: 'Histogram',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: '變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數（上下排列比較）', multiple: false, ...FAC, optional: true },
    ],
    options: [b('density', '疊加密度曲線', false, '選項'), b('normal', '疊加常態曲線', false, '選項', 'density')],
  },
  {
    id: 'chartBar',
    menu: '圖表',
    title: '長條圖',
    titleEn: 'Bar Chart',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: '類別變數', multiple: false, ...FAC },
      { name: 'group', label: '集群（分組）變數', multiple: false, ...FAC, optional: true, hint: '放入後成為集群長條圖或堆疊長條圖。' },
      { name: 'y', label: '摘要變數', multiple: false, ...NUM, optional: true, hint: '長條高度代表這個變數的平均數、中位數或總和；不放則代表次數。' },
    ],
    options: [
      b('percent', '以百分比顯示', false, '選項'),
      {
        name: 'stat',
        type: 'choice',
        label: '摘要變數的統計量',
        default: 'mean',
        choices: [
          { value: 'mean', label: '平均數' },
          { value: 'median', label: '中位數' },
          { value: 'sum', label: '總和' },
        ],
        group: '選項',
      },
      {
        name: 'position',
        type: 'choice',
        label: '有集群變數時的排列',
        default: 'dodge',
        choices: [
          { value: 'dodge', label: '並排（集群長條圖）' },
          { value: 'stack', label: '堆疊' },
          { value: 'fill', label: '堆疊成 100%' },
        ],
        group: '選項',
      },
      {
        name: 'error',
        type: 'choice',
        label: '平均數的誤差線',
        default: 'none',
        choices: [
          { value: 'none', label: '不顯示' },
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
        ],
        group: '選項',
      },
    ],
    build(o) {
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0];
      if (!x) return { kind: 'incomplete', message: '請指定「類別變數」' };
      // 沒有集群或摘要變數時維持原本的簡單長條圖
      if (!y && !group) return { kind: 'chart', spec: { ...chartText(o), kind: 'bar', x, percent: o.opts.percent === true } };
      const stat = (y ? String(o.opts.stat ?? 'mean') : o.opts.percent === true ? 'percent' : 'count') as ChartSpec['stat'];
      return { kind: 'chart', spec: { ...chartText(o), kind: 'barx', x, y, group, stat, position: (o.opts.position as ChartSpec['position']) ?? 'dodge', error: (o.opts.error as ChartSpec['error']) ?? 'none' } };
    },
  },
  {
    id: 'chartLine',
    menu: '圖表',
    title: '折線圖',
    titleEn: 'Line Chart',
    fn: null,
    phase: 2,
    slots: [
      { name: 'x', label: '類別軸變數', multiple: false, ...FAC },
      { name: 'y', label: '摘要變數', multiple: false, ...NUM, optional: true, hint: '不放則畫出各類別的次數。' },
      { name: 'group', label: '分組變數（多條線）', multiple: false, ...FAC, optional: true },
    ],
    options: [
      {
        name: 'stat',
        type: 'choice',
        label: '摘要變數的統計量',
        default: 'mean',
        choices: [
          { value: 'mean', label: '平均數' },
          { value: 'median', label: '中位數' },
          { value: 'sum', label: '總和' },
        ],
        group: '選項',
      },
      b('percent', '沒有摘要變數時以百分比顯示', false, '選項'),
      {
        name: 'error',
        type: 'choice',
        label: '平均數的誤差線',
        default: 'none',
        choices: [
          { value: 'none', label: '不顯示' },
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
        ],
        group: '選項',
      },
    ],
    build(o) {
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0];
      if (!x) return { kind: 'incomplete', message: '請指定「類別軸變數」' };
      const stat = (y ? String(o.opts.stat ?? 'mean') : o.opts.percent === true ? 'percent' : 'count') as ChartSpec['stat'];
      return { kind: 'chart', spec: { ...chartText(o), kind: 'line', x, y, group, stat, error: (o.opts.error as ChartSpec['error']) ?? 'none' } };
    },
  },
  {
    id: 'chartPie',
    menu: '圖表',
    title: '圓餅圖',
    titleEn: 'Pie Chart',
    fn: null,
    phase: 2,
    slots: [{ name: 'x', label: '類別變數', multiple: false, ...FAC }],
    options: [],
    build(o) {
      const x = vars(o, 'x')[0];
      return x ? { kind: 'chart', spec: { ...chartText(o), kind: 'pie', x } } : { kind: 'incomplete', message: '請指定「類別變數」' };
    },
  },
  {
    id: 'chartBox',
    menu: '圖表',
    title: '盒鬚圖',
    titleEn: 'Box Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'y', label: '變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數', multiple: false, ...FAC, optional: true },
    ],
    options: [],
  },
  {
    id: 'chartScatter',
    menu: '圖表',
    title: '散佈圖',
    titleEn: 'Scatter Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: 'X 軸變數', multiple: false, ...NUM },
      { name: 'y', label: 'Y 軸變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數（不同符號）', multiple: false, ...FAC, optional: true },
    ],
    options: [b('regline', '加上迴歸線（有分組時每組各一條）', false, '選項')],
  },
  {
    id: 'chartScatMat',
    menu: '圖表',
    title: '散佈圖矩陣',
    titleEn: 'Scatterplot Matrix',
    fn: null,
    phase: 2,
    slots: [{ name: 'vars', label: '變數', multiple: true, ...NUM, min: 2 }],
    options: [],
    build(o) {
      const vs = vars(o, 'vars');
      if (vs.length < 2) return { kind: 'incomplete', message: '「變數」至少需要 2 個變數' };
      if (vs.length > 8) return { kind: 'incomplete', message: '散佈圖矩陣最多放 8 個變數' };
      return { kind: 'chart', spec: { kind: 'scatmat', vars: vs, title: chartText(o).title } };
    },
  },
  {
    id: 'chartMeans',
    menu: '圖表',
    title: '平均數圖',
    titleEn: 'Means Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'y', label: '依變數', multiple: false, ...NUM },
      { name: 'group', label: '分組變數', multiple: false, ...FAC },
    ],
    options: [
      {
        name: 'error',
        type: 'choice',
        label: '誤差線',
        default: 'ci',
        choices: [
          { value: 'ci', label: '95% 信賴區間' },
          { value: 'se', label: '標準誤' },
          { value: 'none', label: '不顯示' },
        ],
        group: '選項',
      },
    ],
  },
  {
    id: 'chartQQ',
    menu: '圖表',
    title: 'Q-Q 圖',
    titleEn: 'Q-Q Plot',
    fn: null,
    phase: 2,
    slots: [{ name: 'x', label: '變數', multiple: false, ...NUM }],
    options: [],
  },
];
