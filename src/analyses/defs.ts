// 所有分析的定義、選單與組裝入口。各類分析的定義在 defs/ 目錄下。
import type { ChartSpec, ChartStyle } from '../engine/types';
import type { AnalysisDef, AnalysisOptions, Built, OptionDef } from './types';
import { ANOVA } from './defs/anova';
import { BASIC } from './defs/basic';
import { CHARTS } from './defs/charts';
import { CLUSTER } from './defs/cluster';
import { b, chartText, defaultBuild, rValue, vars } from './defs/common';
import { CUSTOM } from './defs/custom';
import { REGRESSION } from './defs/regression';
import { SCALE } from './defs/scale';
import { tx } from '../i18n';

export { defaultBuild, vars };

export const ANALYSES: AnalysisDef[] = [...BASIC, ...ANOVA, ...REGRESSION, ...SCALE, ...CUSTOM, ...CLUSTER, ...CHARTS];

const CHART_KIND: Record<string, ChartSpec['kind']> = {
  chartHist: 'hist',
  chartBar: 'bar',
  chartBox: 'box',
  chartScatter: 'scatter',
  chartMeans: 'means',
  chartQQ: 'qq',
};

const CHART_TEXT: OptionDef[] = [
  { name: 'title', type: 'text', label: 'Chart title', default: '', group: 'Titles and axes', placeholder: '(none)' },
  { name: 'xlab', type: 'text', label: 'X axis label', default: '', group: 'Titles and axes', placeholder: '(auto)' },
  { name: 'ylab', type: 'text', label: 'Y axis label', default: '', group: 'Titles and axes', placeholder: '(auto)' },
];


/** 圖表編輯器：每一種圖表共用的外觀設定 */
const CHART_STYLE: OptionDef[] = [
  {
    name: 'palette',
    type: 'choice',
    label: 'Color scheme',
    default: 'grey',
    choices: [
      { value: 'grey', label: 'Grayscale (still readable when printed in black and white)' },
      { value: 'color', label: 'Color' },
    ],
    group: 'Appearance (chart editor)',
  },
  {
    name: 'color',
    type: 'choice',
    label: 'Bar/box color (when not grouped)',
    default: '',
    choices: [
      { value: '', label: 'Follow color scheme' },
      { value: '#4477AA', label: 'Blue' },
      { value: '#228833', label: 'Green' },
      { value: '#EE6677', label: 'Red' },
      { value: '#CCBB44', label: 'Yellow' },
      { value: '#AA3377', label: 'Purple' },
      { value: '#66CCEE', label: 'Light blue' },
      { value: '#FFFFFF', label: 'White (outline only)' },
      { value: '#555555', label: 'Dark gray' },
    ],
    group: 'Appearance (chart editor)',
  },
  { name: 'fontSize', type: 'number', label: 'Font size (pt)', default: 13, min: 7, max: 28, step: 1, group: 'Appearance (chart editor)' },
  {
    name: 'font',
    type: 'choice',
    label: 'Font',
    default: 'sans',
    choices: [
      { value: 'sans', label: 'Sans-serif' },
      { value: 'serif', label: 'Serif' },
    ],
    group: 'Appearance (chart editor)',
  },
  {
    name: 'legend',
    type: 'choice',
    label: 'Legend position',
    default: '',
    choices: [
      { value: '', label: 'Auto' },
      { value: 'bottom', label: 'Bottom' },
      { value: 'right', label: 'Right' },
      { value: 'top', label: 'Top' },
      { value: 'none', label: 'Hidden' },
    ],
    group: 'Appearance (chart editor)',
  },
  b('grid', 'Show gridlines', false, 'Appearance (chart editor)'),
  b('labels', 'Show values on bars', false, 'Appearance (chart editor)'),
  b('flip', 'Horizontal (bar chart, boxplot)', false, 'Appearance (chart editor)'),
  { name: 'ymin', type: 'text', label: 'Y axis minimum', default: '', group: 'Axis scale', placeholder: '(auto)' },
  { name: 'ymax', type: 'text', label: 'Y axis maximum', default: '', group: 'Axis scale', placeholder: '(auto)' },
  { name: 'ystep', type: 'text', label: 'Y axis tick interval', default: '', group: 'Axis scale', placeholder: '(auto)' },
  { name: 'xmin', type: 'text', label: 'X axis minimum (histogram, scatterplot)', default: '', group: 'Axis scale', placeholder: '(auto)' },
  { name: 'xmax', type: 'text', label: 'X axis maximum (histogram, scatterplot)', default: '', group: 'Axis scale', placeholder: '(auto)' },
  { name: 'xstep', type: 'text', label: 'X axis tick interval (histogram, scatterplot)', default: '', group: 'Axis scale', placeholder: '(auto)' },
  { name: 'width', type: 'number', label: 'Chart width (px)', default: 480, min: 240, max: 1200, step: 20, group: 'Axis scale' },
  { name: 'height', type: 'number', label: 'Chart height (px)', default: 360, min: 180, max: 1200, step: 20, group: 'Axis scale' },
];

/** 把外觀選項整理成 ChartSpec.style；全部維持預設時回傳 undefined（R 端沿用原本的樣式） */
export function chartStyle(o: AnalysisOptions): ChartStyle | undefined {
  const st: ChartStyle = {};
  const numText = (k: 'ymin' | 'ymax' | 'ystep' | 'xmin' | 'xmax' | 'xstep') => {
    const t = String(o.opts[k] ?? '').trim();
    if (t !== '' && Number.isFinite(Number(t))) st[k] = Number(t);
  };
  if (o.opts.palette === 'color') st.palette = 'color';
  if (typeof o.opts.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.opts.color)) st.color = o.opts.color;
  if (typeof o.opts.fontSize === 'number' && o.opts.fontSize !== 13) st.fontSize = o.opts.fontSize;
  if (o.opts.font === 'serif') st.font = 'serif';
  if (typeof o.opts.legend === 'string' && o.opts.legend) st.legend = o.opts.legend as ChartStyle['legend'];
  if (o.opts.grid === true) st.grid = true;
  if (o.opts.labels === true) st.labels = true;
  if (o.opts.flip === true) st.flip = true;
  (['ymin', 'ymax', 'ystep', 'xmin', 'xmax', 'xstep'] as const).forEach(numText);
  return Object.keys(st).length ? st : undefined;
}

/** 不套用圖表編輯器外觀設定的圖表（散佈圖矩陣由 R 的基本繪圖畫、3D 散佈圖由前端畫） */
const NO_STYLE = new Set(['chartScatMat', 'chartScatter3D']);
const ZLAB: OptionDef = { name: 'zlab', type: 'text', label: 'Z axis label', default: '', group: 'Titles and axes', placeholder: '(auto)' };

for (const def of ANALYSES) {
  if (def.fn !== null) continue;
  def.options = [...def.options, ...CHART_TEXT, ...(def.id === 'chartScatter3D' ? [ZLAB] : []), ...(NO_STYLE.has(def.id) ? [] : CHART_STYLE)];
  if (def.build) {
    // 已有自訂組裝的圖表：補上外觀與尺寸
    const inner = def.build;
    def.build = function (o, ctx) {
      const built = inner.call(def, o, ctx);
      if (built.kind === 'chart' && !NO_STYLE.has(def.id)) {
        const st = chartStyle(o);
        if (st) built.spec.style = st;
        if (typeof o.opts.width === 'number' && o.opts.width !== 480) built.spec.width = o.opts.width;
        if (typeof o.opts.height === 'number' && o.opts.height !== 360) built.spec.height = o.opts.height;
      }
      return built;
    };
    continue;
  }
  def.build = function (o) {
    for (const s of def.slots) {
      if (!s.optional && vars(o, s.name).length === 0) return { kind: 'incomplete', message: tx('Specify “{0}”', tx(s.label)) };
    }
    const one = (k: string) => vars(o, k)[0];
    return {
      kind: 'chart',
      spec: {
        ...chartText(o),
        kind: CHART_KIND[def.id],
        x: one('x'),
        y: one('y'),
        group: one('group'),
        density: o.opts.density === true,
        normal: o.opts.normal === true,
        regline: o.opts.regline === true,
        percent: o.opts.percent === true,
        error: (o.opts.error as 'ci' | 'se' | 'none') ?? 'ci',
        style: chartStyle(o),
        ...(typeof o.opts.width === 'number' && o.opts.width !== 480 ? { width: o.opts.width } : {}),
        ...(typeof o.opts.height === 'number' && o.opts.height !== 360 ? { height: o.opts.height } : {}),
      },
    };
  };
}

export const ANALYSIS_BY_ID: Record<string, AnalysisDef> = Object.fromEntries(ANALYSES.map((d) => [d.id, d]));

/**
 * 選單採 SPSS「分析」選單的階層與繁體中文用語，讓既有 SPSS 教材的操作路徑可以沿用。
 * [分組, 選單名稱]
 */
const SPSS_MENU: Record<string, [string, string]> = {
  frequencies: ['Descriptive Statistics', 'Frequency Table'],
  descriptives: ['Descriptive Statistics', 'Summary Descriptives'],
  contTables: ['Descriptive Statistics', 'Crosstabs (Chi-Square Test of Independence)'],
  ttestOneS: ['Compare Means', 'One-Sample T Test'],
  ttestIS: ['Compare Means', 'Independent-Samples T Test'],
  ttestPS: ['Compare Means', 'Paired-Samples T Test'],
  anovaOneW: ['Compare Means', 'One-Way ANOVA'],
  anova: ['General Linear Model', 'Univariate'],
  mancova: ['General Linear Model', 'Multivariate'],
  anovaRM: ['General Linear Model', 'Repeated Measures'],
  corrMatrix: ['Correlate', 'Bivariate'],
  corrPart: ['Correlate', 'Partial Correlations'],
  linReg: ['Regression', 'Linear'],
  stepReg: ['Regression', 'Linear (Stepwise Selection)'],
  mixed: ['Mixed Models', 'Linear'],
  discrim: ['Classify', 'Discriminant'],
  survKM: ['Survival', 'Kaplan-Meier'],
  survCox: ['Survival', 'Cox Regression'],
  logRegBin: ['Regression', 'Binary Logistic'],
  logRegMulti: ['Regression', 'Multinomial Logistic'],
  logRegOrd: ['Regression', 'Ordinal Regression'],
  logLinear: ['Loglinear', 'General'],
  clusterKM: ['Classify', 'K-Means Cluster'],
  clusterH: ['Classify', 'Hierarchical Cluster Analysis'],
  efa: ['Dimension Reduction', 'Factor (Exploratory Factor Analysis)'],
  pca: ['Dimension Reduction', 'Factor (Principal Components Analysis)'],
  reliability: ['Scale', 'Reliability Analysis'],
  cfa: ['Scale', 'Confirmatory Factor Analysis'],
  propTestN: ['Nonparametric Tests', 'Chi-Square (Goodness of Fit)'],
  propTest2: ['Nonparametric Tests', 'Binomial'],
  anovaNP: ['Nonparametric Tests', 'K Independent Samples (Kruskal-Wallis)'],
  anovaRMNP: ['Nonparametric Tests', 'K Related Samples (Friedman)'],
  contTablesPaired: ['Nonparametric Tests', '2 Related Samples (McNemar)'],
};
for (const def of ANALYSES) {
  const m = SPSS_MENU[def.id];
  if (m) [def.menu, def.menuLabel] = m;
  else if (def.fn === null) def.menu = 'Graphs';
}

/** 「分析」選單下的分組順序 */
export const ANALYZE_GROUPS = ['Descriptive Statistics', 'Compare Means', 'General Linear Model', 'Mixed Models', 'Correlate', 'Regression', 'Loglinear', 'Classify', 'Dimension Reduction', 'Scale', 'Nonparametric Tests', 'Survival'];
export const CHART_MENU = 'Graphs';

export function defaultOptions(def: AnalysisDef): AnalysisOptions {
  const slots: AnalysisOptions['slots'] = {};
  for (const s of def.slots) slots[s.name] = [];
  const opts: AnalysisOptions['opts'] = {};
  // 文字選項的預設值（例如因素名稱）依目前的介面語言
  for (const od of def.options) opts[od.name] = (od.type === 'text' && od.default ? tx(od.default) : od.default) as never;
  return { slots, opts };
}

export function build(def: AnalysisDef, o: AnalysisOptions): Built {
  const ctx = { varNames: new Set<string>() };
  return def.build ? def.build(o, ctx) : defaultBuild(def, o);
}

/** 檢查「enabledIf」條件：'opt'、'opt=value'、'opt!=value' */
export function optionEnabled(od: OptionDef, opts: AnalysisOptions['opts']): boolean {
  if (!od.enabledIf) return true;
  const m = od.enabledIf.match(/^(\w+)(!=|=)?(.*)$/);
  if (!m) return true;
  const cur = opts[m[1]];
  if (!m[2]) return cur === true;
  return m[2] === '=' ? String(cur) === m[3] : String(cur) !== m[3];
}


/** 產生可貼到 RStudio 執行的 R 語法 */
export function rSyntax(def: AnalysisDef, o: AnalysisOptions): string | null {
  const built = build(def, o);
  if (built.kind !== 'jmv') return null;
  if (def.syntax) return def.syntax(o);
  const lines = Object.entries(built.req.args).map(([k, v]) => `    ${k} = ${rValue(v)}`);
  const extra = def.syntaxExtra?.(o);
  return `jmv::${built.req.fn}(\n    data = data,\n${lines.join(',\n')})${extra ? '\n' + extra : ''}`;
}
