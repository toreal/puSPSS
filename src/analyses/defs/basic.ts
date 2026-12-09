// 描述統計與 t 檢定的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { FAC, HYP_IS, HYP_PS, NUM, b, ciWidth, defaultBuild } from './common';

export const BASIC: AnalysisDef[] = [
  // ---------------------------------------------------------------- 描述統計
  {
    id: 'descriptives',
    menu: '描述統計',
    title: '描述性統計',
    titleEn: 'Descriptives',
    fn: 'descriptives',
    phase: 1,
    slots: [
      { name: 'vars', label: '變數', multiple: true, accepts: ['continuous', 'ordinal', 'nominal'], role: 'auto' },
      { name: 'splitBy', label: '分組變數', multiple: true, ...FAC, optional: true },
    ],
    options: [
      b('n', '個數 N', true, '樣本'),
      b('missing', '遺漏值個數', true, '樣本'),
      b('mean', '平均數 Mean', true, '集中趨勢'),
      b('median', '中位數 Median', true, '集中趨勢'),
      b('mode', '眾數 Mode', false, '集中趨勢'),
      b('sum', '總和 Sum', false, '集中趨勢'),
      b('sd', '標準差 SD', true, '離散程度'),
      b('variance', '變異數 Variance', false, '離散程度'),
      b('range', '全距 Range', false, '離散程度'),
      b('min', '最小值', true, '離散程度'),
      b('max', '最大值', true, '離散程度'),
      b('iqr', '四分位距 IQR', false, '離散程度'),
      b('se', '平均數標準誤 SE', false, '離散程度'),
      b('ci', '平均數信賴區間', false, '離散程度'),
      b('pcEqGr', '四分位數 Quartiles', false, '百分位數'),
      b('skew', '偏態 Skewness', false, '分配形狀'),
      b('kurt', '峰度 Kurtosis', false, '分配形狀'),
      b('sw', 'Shapiro-Wilk 常態性檢定', false, '分配形狀'),
      b('hist', '直方圖', false, '圖表'),
      b('dens', '密度曲線', false, '圖表'),
      b('box', '盒鬚圖', false, '圖表'),
      b('bar', '長條圖（類別變數）', false, '圖表'),
      b('qq', 'Q-Q 圖', false, '圖表'),
    ],
    build(o) {
      return defaultBuild(this, o, { pcNEqGr: 4, freq: false });
    },
    explain:
      '平均數與標準差描述連續變數的集中與離散程度；偏態與峰度接近 0 表示分配接近常態。Shapiro-Wilk 檢定的 p 值小於 .05 時，表示資料顯著偏離常態分配。',
  },
  {
    id: 'frequencies',
    menu: '描述統計',
    title: '次數分配',
    titleEn: 'Frequencies',
    fn: 'descriptives',
    phase: 1,
    slots: [{ name: 'vars', label: '變數（名義或次序）', multiple: true, ...FAC }],
    options: [b('bar', '長條圖', false, '圖表'), b('mode', '眾數 Mode', false, '統計量')],
    build(o) {
      return defaultBuild(this, o, {
        freq: true,
        n: true,
        missing: true,
        mean: false,
        median: false,
        sd: false,
        min: false,
        max: false,
      });
    },
    explain: '次數分配表列出每個類別的個數、百分比與累積百分比。',
  },

  // ------------------------------------------------------------------ t 檢定
  {
    id: 'ttestOneS',
    menu: 't 檢定',
    title: '單一樣本 t 檢定',
    titleEn: 'One Sample T-Test',
    fn: 'ttestOneS',
    phase: 1,
    slots: [{ name: 'vars', label: '檢定變數', multiple: true, ...NUM }],
    options: [
      { name: 'testValue', type: 'number', label: '檢定值', default: 0, step: 1, group: '假設' },
      {
        name: 'hypothesis',
        type: 'choice',
        label: '對立假設',
        default: 'dt',
        choices: [
          { value: 'dt', label: '≠ 檢定值（雙尾）' },
          { value: 'gt', label: '> 檢定值' },
          { value: 'lt', label: '< 檢定值' },
        ],
        group: '假設',
      },
      b('students', "Student's t", true, '檢定'),
      b('wilcoxon', 'Wilcoxon 符號等級檢定', false, '檢定'),
      b('meanDiff', '平均差', true, '附加統計量'),
      b('ci', '平均差的信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
      b('effectSize', "效果量 Cohen's d", true, '附加統計量'),
      b('desc', '描述統計', true, '附加統計量'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      b('plots', '平均數圖', false, '圖表'),
    ],
    explain: '檢定樣本平均數是否與指定的檢定值不同。p 值小於 .05 時拒絕「母體平均數等於檢定值」的虛無假設。',
  },
  {
    id: 'ttestIS',
    menu: 't 檢定',
    title: '獨立樣本 t 檢定',
    titleEn: 'Independent Samples T-Test',
    fn: 'ttestIS',
    phase: 1,
    slots: [
      { name: 'vars', label: '依變數', multiple: true, ...NUM },
      { name: 'group', label: '分組變數（恰好兩組）', multiple: false, ...FAC },
    ],
    options: [
      b('students', "Student's t（假設變異數相等）", true, '檢定'),
      b('welchs', "Welch's t（不假設變異數相等）", true, '檢定'),
      b('mann', 'Mann-Whitney U', false, '檢定'),
      { name: 'hypothesis', type: 'choice', label: '對立假設', default: 'different', choices: HYP_IS, group: '假設' },
      b('meanDiff', '平均差與標準誤', true, '附加統計量'),
      b('ci', '平均差的信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
      b('effectSize', "效果量 Cohen's d", true, '附加統計量'),
      b('desc', '組別描述統計', true, '附加統計量'),
      b('eqv', '變異數同質性檢定 Levene', true, '假設檢查'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      b('plots', '平均數圖', false, '圖表'),
    ],
    explain:
      '比較兩個獨立組別的平均數。先看 Levene 檢定：p ≥ .05 可採用 Student\'s t；p < .05 表示兩組變異數不相等，應採用 Welch\'s t。',
  },
  {
    id: 'ttestPS',
    menu: 't 檢定',
    title: '成對樣本 t 檢定',
    titleEn: 'Paired Samples T-Test',
    fn: 'ttestPS',
    phase: 1,
    slots: [{ name: 'pairs', label: '成對變數', multiple: true, ...NUM, kind: 'pairs' }],
    options: [
      b('students', "Student's t", true, '檢定'),
      b('wilcoxon', 'Wilcoxon 符號等級檢定', false, '檢定'),
      { name: 'hypothesis', type: 'choice', label: '對立假設', default: 'different', choices: HYP_PS, group: '假設' },
      b('meanDiff', '平均差與標準誤', true, '附加統計量'),
      b('ci', '平均差的信賴區間', true, '附加統計量'),
      ciWidth('附加統計量'),
      b('effectSize', "效果量 Cohen's d", true, '附加統計量'),
      b('desc', '描述統計', true, '附加統計量'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      b('plots', '平均數圖', false, '圖表'),
    ],
    build(o) {
      const raw = (o.slots.pairs ?? []) as { i1: string | null; i2: string | null }[];
      const pairs = raw.filter((p) => p && typeof p === 'object' && p.i1 && p.i2) as { i1: string; i2: string }[];
      if (pairs.length === 0) return { kind: 'incomplete', message: '請指定至少一組成對變數（各選兩個變數）' };
      const roles: Record<string, Role> = {};
      for (const p of pairs) {
        roles[p.i1] = 'numeric';
        roles[p.i2] = 'numeric';
      }
      const args: Record<string, unknown> = { pairs };
      for (const od of this.options) args[od.name] = o.opts[od.name] ?? od.default;
      return { kind: 'jmv', req: { fn: 'ttestPS', args, roles } };
    },
    explain: '比較同一批受試者在兩次測量上的平均數差異，例如前測與後測。',
  },
];
