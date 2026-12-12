// 圖表的分析定義。
import type { ChartSpec } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { ALL, FAC, NUM, b, chartText, need, vars } from './common';
import { tx } from '../../i18n';

export const CHARTS: AnalysisDef[] = [
  // -------------------------------------------------------------------- 圖表
  {
    id: 'chartBuilder',
    menu: 'Plots',
    title: 'Chart Builder',
    titleEn: 'Chart Builder',
    fn: null,
    phase: 2,
    slots: [
      { name: 'x', label: 'X-axis variable', multiple: false, accepts: ALL, role: 'auto', optional: true, hint: 'Bar, line and pie charts take a categorical variable; scatterplots and histograms take a continuous variable; boxplots take a grouping variable (optional).' },
      { name: 'y', label: 'Y-axis variable', multiple: false, ...NUM, optional: true, hint: 'Bar and line charts: the variable to summarize with a statistic such as the mean (not needed when showing frequencies).' },
      { name: 'group', label: 'Grouping (legend)', multiple: false, ...FAC, optional: true },
      { name: 'panel', label: 'Panels (split into small multiples)', multiple: false, ...FAC, optional: true },
    ],
    options: [
      {
        name: 'type',
        type: 'choice',
        label: 'Chart type',
        default: 'barx',
        choices: [
          { value: 'barx', label: 'Bar chart' },
          { value: 'line', label: 'Line chart' },
          { value: 'area', label: 'Area chart' },
          { value: 'pie', label: 'Pie chart' },
          { value: 'scatter', label: 'Scatterplot' },
          { value: 'hist', label: 'Histogram' },
          { value: 'box', label: 'Boxplot' },
        ],
        group: 'Chart type',
      },
      {
        name: 'stat',
        type: 'choice',
        label: 'Statistic (bar, line and area charts)',
        default: 'count',
        choices: [
          { value: 'count', label: 'Frequency' },
          { value: 'percent', label: 'Percent' },
          { value: 'mean', label: 'Mean of Y' },
          { value: 'median', label: 'Median of Y' },
          { value: 'sum', label: 'Sum of Y' },
        ],
        group: 'Options',
      },
      {
        name: 'position',
        type: 'choice',
        label: 'Bar arrangement when grouped',
        default: 'dodge',
        choices: [
          { value: 'dodge', label: 'Side by side (clustered bar chart)' },
          { value: 'stack', label: 'Stacked' },
          { value: 'fill', label: 'Stacked to 100%' },
        ],
        group: 'Options',
        enabledIf: 'type=barx',
      },
      {
        name: 'error',
        type: 'choice',
        label: 'Error bars for means',
        default: 'none',
        choices: [
          { value: 'none', label: 'Hidden' },
          { value: 'ci', label: '95% confidence interval' },
          { value: 'se', label: 'Standard error' },
        ],
        group: 'Options',
        enabledIf: 'stat=mean',
      },
      b('regline', 'Add regression line to scatterplot', false, 'Options', 'type=scatter'),
      b('density', 'Overlay density curve on histogram', false, 'Options', 'type=hist'),
    ],
    build(o) {
      const type = String(o.opts.type ?? 'barx') as ChartSpec['kind'];
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0], panel = vars(o, 'panel')[0];
      const stat = String(o.opts.stat ?? 'count') as ChartSpec['stat'];
      const needsY = stat !== 'count' && stat !== 'percent';
      const base = { ...chartText(o), panel };
      if (type === 'barx' || type === 'line' || type === 'area') {
        const bad = need(!!x, tx('Specify the “X-axis variable” (categorical variable)')) ?? need(!needsY || !!y, tx('Specify the “Y-axis variable”, or change the statistic to frequency or percent'));
        return bad ?? { kind: 'chart', spec: { ...base, kind: type, x, y: needsY ? y : undefined, group, stat, position: o.opts.position as ChartSpec['position'], error: o.opts.error as ChartSpec['error'] } };
      }
      if (type === 'pie') return need(!!x, tx('Specify the “X-axis variable” (categorical variable)')) ?? { kind: 'chart', spec: { ...base, kind: 'pie', x } };
      if (type === 'scatter') {
        return need(!!x && !!y, tx('A scatterplot requires an “X-axis variable” and a “Y-axis variable”')) ?? { kind: 'chart', spec: { ...base, kind: 'scatter', x, y, group, regline: o.opts.regline === true } };
      }
      if (type === 'hist') return need(!!x, tx('Specify the “X-axis variable” (continuous variable)')) ?? { kind: 'chart', spec: { ...base, kind: 'hist', x, group, density: o.opts.density === true } };
      return need(!!y, tx('A boxplot requires a “Y-axis variable”')) ?? { kind: 'chart', spec: { ...base, kind: 'box', y, group: x } };
    },
    explain: 'Choose a chart type in the gallery, then drag variables from the left onto the X axis, Y axis, Grouping and Panels areas of the canvas (or select a variable first and click the ➜ of a drop zone). By default groups are distinguished by different shades of gray, line types or symbols, so they remain readable when printed in black and white; for color, font size or axis scale settings, go to “Appearance” below. Panels split the chart into small multiples by category.',
  },
  {
    id: 'chartHist',
    menu: 'Plots',
    title: 'Histogram',
    titleEn: 'Histogram',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: 'Variables', multiple: false, ...NUM },
      { name: 'group', label: 'Grouping variable (stacked vertically for comparison)', multiple: false, ...FAC, optional: true },
    ],
    options: [b('density', 'Overlay density curve', false, 'Options'), b('normal', 'Overlay normal curve', false, 'Options', 'density')],
  },
  {
    id: 'chartBar',
    menu: 'Plots',
    title: 'Bar chart',
    titleEn: 'Bar Chart',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: 'Category variable', multiple: false, ...FAC },
      { name: 'group', label: 'Cluster (grouping) variable', multiple: false, ...FAC, optional: true, hint: 'Adding one produces a clustered or stacked bar chart.' },
      { name: 'y', label: 'Summary variable', multiple: false, ...NUM, optional: true, hint: 'Bar height represents the mean, median or sum of this variable; if left empty, it represents the frequency.' },
    ],
    options: [
      b('percent', 'Show as percent', false, 'Options'),
      {
        name: 'stat',
        type: 'choice',
        label: 'Statistic for the summary variable',
        default: 'mean',
        choices: [
          { value: 'mean', label: 'Mean value' },
          { value: 'median', label: 'Median value' },
          { value: 'sum', label: 'Sum of values' },
        ],
        group: 'Options',
      },
      {
        name: 'position',
        type: 'choice',
        label: 'Arrangement with a cluster variable',
        default: 'dodge',
        choices: [
          { value: 'dodge', label: 'Side by side (clustered bar chart)' },
          { value: 'stack', label: 'Stacked' },
          { value: 'fill', label: 'Stacked to 100%' },
        ],
        group: 'Options',
      },
      {
        name: 'error',
        type: 'choice',
        label: 'Error bars for means',
        default: 'none',
        choices: [
          { value: 'none', label: 'Hidden' },
          { value: 'ci', label: '95% confidence interval' },
          { value: 'se', label: 'Standard error' },
        ],
        group: 'Options',
      },
    ],
    build(o) {
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0];
      if (!x) return { kind: 'incomplete', message: tx('Specify the “Category variable”') };
      // 沒有集群或摘要變數時維持原本的簡單長條圖
      if (!y && !group) return { kind: 'chart', spec: { ...chartText(o), kind: 'bar', x, percent: o.opts.percent === true } };
      const stat = (y ? String(o.opts.stat ?? 'mean') : o.opts.percent === true ? 'percent' : 'count') as ChartSpec['stat'];
      return { kind: 'chart', spec: { ...chartText(o), kind: 'barx', x, y, group, stat, position: (o.opts.position as ChartSpec['position']) ?? 'dodge', error: (o.opts.error as ChartSpec['error']) ?? 'none' } };
    },
  },
  {
    id: 'chartLine',
    menu: 'Plots',
    title: 'Line chart',
    titleEn: 'Line Chart',
    fn: null,
    phase: 2,
    slots: [
      { name: 'x', label: 'Category axis variable', multiple: false, ...FAC },
      { name: 'y', label: 'Summary variable', multiple: false, ...NUM, optional: true, hint: 'If left empty, the frequency of each category is plotted.' },
      { name: 'group', label: 'Grouping variable (multiple lines)', multiple: false, ...FAC, optional: true },
    ],
    options: [
      {
        name: 'stat',
        type: 'choice',
        label: 'Statistic for the summary variable',
        default: 'mean',
        choices: [
          { value: 'mean', label: 'Mean value' },
          { value: 'median', label: 'Median value' },
          { value: 'sum', label: 'Sum of values' },
        ],
        group: 'Options',
      },
      b('percent', 'Show as percent when there is no summary variable', false, 'Options'),
      {
        name: 'error',
        type: 'choice',
        label: 'Error bars for means',
        default: 'none',
        choices: [
          { value: 'none', label: 'Hidden' },
          { value: 'ci', label: '95% confidence interval' },
          { value: 'se', label: 'Standard error' },
        ],
        group: 'Options',
      },
    ],
    build(o) {
      const x = vars(o, 'x')[0], y = vars(o, 'y')[0], group = vars(o, 'group')[0];
      if (!x) return { kind: 'incomplete', message: tx('Specify the “Category axis variable”') };
      const stat = (y ? String(o.opts.stat ?? 'mean') : o.opts.percent === true ? 'percent' : 'count') as ChartSpec['stat'];
      return { kind: 'chart', spec: { ...chartText(o), kind: 'line', x, y, group, stat, error: (o.opts.error as ChartSpec['error']) ?? 'none' } };
    },
  },
  {
    id: 'chartPie',
    menu: 'Plots',
    title: 'Pie chart',
    titleEn: 'Pie Chart',
    fn: null,
    phase: 2,
    slots: [{ name: 'x', label: 'Category variable', multiple: false, ...FAC }],
    options: [],
    build(o) {
      const x = vars(o, 'x')[0];
      return x ? { kind: 'chart', spec: { ...chartText(o), kind: 'pie', x } } : { kind: 'incomplete', message: tx('Specify the “Category variable”') };
    },
  },
  {
    id: 'chartBox',
    menu: 'Plots',
    title: 'Boxplot',
    titleEn: 'Box Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'y', label: 'Variables', multiple: false, ...NUM },
      { name: 'group', label: 'Grouping variable', multiple: false, ...FAC, optional: true },
    ],
    options: [],
  },
  {
    id: 'chartScatter',
    menu: 'Plots',
    title: 'Scatterplot',
    titleEn: 'Scatter Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'x', label: 'X-axis variable', multiple: false, ...NUM },
      { name: 'y', label: 'Y-axis variable', multiple: false, ...NUM },
      { name: 'group', label: 'Grouping variable (different symbols)', multiple: false, ...FAC, optional: true },
    ],
    options: [b('regline', 'Add regression line (one per group when grouped)', false, 'Options')],
  },
  {
    id: 'chartScatMat',
    menu: 'Plots',
    title: 'Scatterplot matrix',
    titleEn: 'Scatterplot Matrix',
    fn: null,
    phase: 2,
    slots: [{ name: 'vars', label: 'Variables', multiple: true, ...NUM, min: 2 }],
    options: [],
    build(o) {
      const vs = vars(o, 'vars');
      if (vs.length < 2) return { kind: 'incomplete', message: tx('“Variables” requires at least 2 variables') };
      if (vs.length > 8) return { kind: 'incomplete', message: tx('A scatterplot matrix accepts at most 8 variables') };
      return { kind: 'chart', spec: { kind: 'scatmat', vars: vs, title: chartText(o).title } };
    },
  },
  {
    id: 'chartScatter3D',
    menu: 'Plots',
    title: '3-D Scatterplot',
    titleEn: '3-D Scatter Plot',
    fn: null,
    phase: 2,
    slots: [
      { name: 'x', label: 'X-axis variable', multiple: false, ...NUM },
      { name: 'y', label: 'Y-axis variable (depth)', multiple: false, ...NUM },
      { name: 'z', label: 'Z-axis variable (vertical)', multiple: false, ...NUM },
      { name: 'group', label: 'Grouping variable (different colors)', multiple: false, ...FAC, optional: true },
    ],
    options: [
      b('plane', 'Regression plane (Z predicted from X and Y)', false, 'Options'),
      b('drop', 'Drop lines from each point to the floor', false, 'Options'),
      { name: 'size', type: 'number', label: 'Point size (%)', default: 100, min: 30, max: 300, step: 10, group: 'Options' },
    ],
    build(o) {
      const [x, y, z] = [vars(o, 'x')[0], vars(o, 'y')[0], vars(o, 'z')[0]];
      const bad = need(!!x && !!y && !!z, tx('A 3-D scatterplot needs the X-axis, Y-axis and Z-axis variables'));
      if (bad) return bad;
      if (new Set([x, y, z]).size < 3) return { kind: 'incomplete', message: tx('The X-axis, Y-axis and Z-axis variables must be three different variables') };
      const size = Number(o.opts.size);
      const zlab = String(o.opts.zlab ?? '').trim();
      return {
        kind: 'chart',
        spec: { ...chartText(o), kind: 'scatter3d', x, y, z, group: vars(o, 'group')[0], zlab: zlab || undefined, plane: o.opts.plane === true, drop: o.opts.drop === true, size: Number.isFinite(size) && size > 0 ? size / 100 : 1 },
      };
    },
    explain:
      'Each point is one case, placed by its values on three variables. Drag the chart to rotate it: a cloud of points that looks shapeless from one angle may show a clear pattern from another. The regression plane shows the Z value predicted from X and Y; points far above or below the plane are poorly predicted.',
  },
  {
    id: 'chartMeans',
    menu: 'Plots',
    title: 'Means plot',
    titleEn: 'Means Plot',
    fn: null,
    phase: 1,
    slots: [
      { name: 'y', label: 'Dependent variable', multiple: false, ...NUM },
      { name: 'group', label: 'Grouping variable', multiple: false, ...FAC },
    ],
    options: [
      {
        name: 'error',
        type: 'choice',
        label: 'Error bars',
        default: 'ci',
        choices: [
          { value: 'ci', label: '95% confidence interval' },
          { value: 'se', label: 'Standard error' },
          { value: 'none', label: 'Hidden' },
        ],
        group: 'Options',
      },
    ],
  },
  {
    id: 'chartQQ',
    menu: 'Plots',
    title: 'Q-Q plot',
    titleEn: 'Q-Q Plot',
    fn: null,
    phase: 2,
    slots: [{ name: 'x', label: 'Variables', multiple: false, ...NUM }],
    options: [],
  },
];
