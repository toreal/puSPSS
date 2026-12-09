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
  { name: 'title', type: 'text', label: '圖表標題', default: '', group: '標題與座標軸', placeholder: '（無）' },
  { name: 'xlab', type: 'text', label: 'X 軸標籤', default: '', group: '標題與座標軸', placeholder: '（自動）' },
  { name: 'ylab', type: 'text', label: 'Y 軸標籤', default: '', group: '標題與座標軸', placeholder: '（自動）' },
];


/** 圖表編輯器：每一種圖表共用的外觀設定 */
const CHART_STYLE: OptionDef[] = [
  {
    name: 'palette',
    type: 'choice',
    label: '配色',
    default: 'grey',
    choices: [
      { value: 'grey', label: '灰階（印成黑白仍可辨識）' },
      { value: 'color', label: '彩色' },
    ],
    group: '外觀（圖表編輯器）',
  },
  {
    name: 'color',
    type: 'choice',
    label: '長條／盒子的顏色（沒有分組時）',
    default: '',
    choices: [
      { value: '', label: '依配色' },
      { value: '#4477AA', label: '藍' },
      { value: '#228833', label: '綠' },
      { value: '#EE6677', label: '紅' },
      { value: '#CCBB44', label: '黃' },
      { value: '#AA3377', label: '紫' },
      { value: '#66CCEE', label: '淺藍' },
      { value: '#FFFFFF', label: '白（只有外框）' },
      { value: '#555555', label: '深灰' },
    ],
    group: '外觀（圖表編輯器）',
  },
  { name: 'fontSize', type: 'number', label: '字級 (pt)', default: 13, min: 7, max: 28, step: 1, group: '外觀（圖表編輯器）' },
  {
    name: 'font',
    type: 'choice',
    label: '字型',
    default: 'sans',
    choices: [
      { value: 'sans', label: '黑體（無襯線）' },
      { value: 'serif', label: '明體（襯線）' },
    ],
    group: '外觀（圖表編輯器）',
  },
  {
    name: 'legend',
    type: 'choice',
    label: '圖例位置',
    default: '',
    choices: [
      { value: '', label: '自動' },
      { value: 'bottom', label: '下方' },
      { value: 'right', label: '右側' },
      { value: 'top', label: '上方' },
      { value: 'none', label: '不顯示' },
    ],
    group: '外觀（圖表編輯器）',
  },
  b('grid', '顯示格線', false, '外觀（圖表編輯器）'),
  b('labels', '在長條上標示數值', false, '外觀（圖表編輯器）'),
  b('flip', '橫向（長條圖、盒鬚圖）', false, '外觀（圖表編輯器）'),
  { name: 'ymin', type: 'text', label: 'Y 軸最小值', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'ymax', type: 'text', label: 'Y 軸最大值', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'ystep', type: 'text', label: 'Y 軸刻度間距', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'xmin', type: 'text', label: 'X 軸最小值（直方圖、散佈圖）', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'xmax', type: 'text', label: 'X 軸最大值（直方圖、散佈圖）', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'xstep', type: 'text', label: 'X 軸刻度間距（直方圖、散佈圖）', default: '', group: '座標軸刻度', placeholder: '（自動）' },
  { name: 'width', type: 'number', label: '圖寬 (px)', default: 480, min: 240, max: 1200, step: 20, group: '座標軸刻度' },
  { name: 'height', type: 'number', label: '圖高 (px)', default: 360, min: 180, max: 1200, step: 20, group: '座標軸刻度' },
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

for (const def of ANALYSES) {
  if (def.fn !== null) continue;
  def.options = [...def.options, ...CHART_TEXT, ...(def.id === 'chartScatMat' ? [] : CHART_STYLE)];
  if (def.build) {
    // 已有自訂組裝的圖表：補上外觀與尺寸
    const inner = def.build;
    def.build = function (o, ctx) {
      const built = inner.call(def, o, ctx);
      if (built.kind === 'chart' && def.id !== 'chartScatMat') {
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
      if (!s.optional && vars(o, s.name).length === 0) return { kind: 'incomplete', message: `請指定「${s.label}」` };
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
  frequencies: ['敘述統計', '次數分配表'],
  descriptives: ['敘述統計', '描述性統計量'],
  contTables: ['敘述統計', '交叉表（卡方獨立性檢定）'],
  ttestOneS: ['比較平均數法', '單一樣本 T 檢定'],
  ttestIS: ['比較平均數法', '獨立樣本 T 檢定'],
  ttestPS: ['比較平均數法', '成對樣本 T 檢定'],
  anovaOneW: ['比較平均數法', '單因子變異數分析'],
  anova: ['一般線性模型', '單變量'],
  mancova: ['一般線性模型', '多變量'],
  anovaRM: ['一般線性模型', '重複量數'],
  corrMatrix: ['相關', '雙變數'],
  corrPart: ['相關', '偏相關'],
  linReg: ['迴歸', '線性'],
  stepReg: ['迴歸', '線性（逐步選取）'],
  mixed: ['混合模型', '線性'],
  discrim: ['分類', '區別'],
  survKM: ['存活分析', 'Kaplan-Meier'],
  survCox: ['存活分析', 'Cox 迴歸'],
  logRegBin: ['迴歸', '二元 Logistic'],
  logRegMulti: ['迴歸', '多項式 Logistic'],
  logRegOrd: ['迴歸', '次序的'],
  logLinear: ['對數線性', '一般化'],
  clusterKM: ['分類', 'K 平均數集群'],
  clusterH: ['分類', '階層集群分析'],
  efa: ['維度縮減', '因子（探索性因素分析）'],
  pca: ['維度縮減', '因子（主成分分析）'],
  reliability: ['尺度', '信度分析'],
  cfa: ['尺度', '驗證性因素分析'],
  propTestN: ['無母數檢定', '卡方（適合度檢定）'],
  propTest2: ['無母數檢定', '二項式'],
  anovaNP: ['無母數檢定', 'K 個獨立樣本（Kruskal-Wallis）'],
  anovaRMNP: ['無母數檢定', 'K 個相關樣本（Friedman）'],
  contTablesPaired: ['無母數檢定', '2 個相關樣本（McNemar）'],
};
for (const def of ANALYSES) {
  const m = SPSS_MENU[def.id];
  if (m) [def.menu, def.menuLabel] = m;
  else if (def.fn === null) def.menu = '統計圖';
}

/** 「分析」選單下的分組順序 */
export const ANALYZE_GROUPS = ['敘述統計', '比較平均數法', '一般線性模型', '混合模型', '相關', '迴歸', '對數線性', '分類', '維度縮減', '尺度', '無母數檢定', '存活分析'];
export const CHART_MENU = '統計圖';

export function defaultOptions(def: AnalysisDef): AnalysisOptions {
  const slots: AnalysisOptions['slots'] = {};
  for (const s of def.slots) slots[s.name] = [];
  const opts: AnalysisOptions['opts'] = {};
  for (const od of def.options) opts[od.name] = od.default as never;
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
