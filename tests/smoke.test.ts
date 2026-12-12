// 冒煙測試：每個分析定義以「預設選項」與「全部選項開啟」各跑一次。
// 同時用來蒐集結果中出現的英文字串（翻譯對照）與實際載入的 R 套件（瘦身清單）。
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSES, build, defaultOptions } from '../src/analyses/defs';
import type { AnalysisDef, AnalysisOptions } from '../src/analyses/types';
import type { RItem, RunResult } from '../src/engine/types';
import { NodeWebREngine } from './node-engine';
import { classData, images, payload, plots3d, tables } from './helpers';

const engine = new NodeWebREngine();
const strings = new Set<string>();

function collect(items: RItem[]) {
  for (const it of items) {
    if (it.title) strings.add(it.title);
    if (it.type === 'group') collect(it.items);
    if (it.type === 'table') {
      for (const c of it.columns) {
        if (c.title) strings.add(c.title);
        if (c.superTitle) strings.add(c.superTitle);
      }
      for (const n of it.notes) strings.add('NOTE: ' + n);
      for (const r of it.rows) for (const c of r) {
        if (typeof c.v === 'string' && c.v) strings.add('CELL: ' + c.v);
        for (const f of c.fn ?? []) strings.add('NOTE: ' + f);
      }
    }
  }
}

const SLOTS: Record<string, AnalysisOptions['slots']> = {
  descriptives: { vars: ['期中考', '期末考', '年級', '地區'], splitBy: ['性別'] },
  frequencies: { vars: ['地區', '年級', '性別'] },
  ttestOneS: { vars: ['期中考', '期末考'] },
  ttestIS: { vars: ['期中考', '期末考'], group: ['性別'] },
  ttestPS: { pairs: [{ i1: '前測', i2: '後測' }, { i1: '期中考', i2: '期末考' }] },
  anovaOneW: { deps: ['期中考', '期末考'], group: ['地區'] },
  anova: { dep: ['期末考'], factors: ['性別', '地區'], covs: [] },
  anovaRM: { rmVars: ['前測', '後測', '追蹤'], bs: ['性別'] },
  corrMatrix: { vars: ['期中考', '期末考', '讀書時數'] },
  linReg: { dep: ['期末考'], covs: ['期中考'], factors: ['性別'], covs2: ['讀書時數'], factors2: ['地區'] },
  logRegBin: { dep: ['及格'], covs: ['期中考'], factors: ['性別'], covs2: ['讀書時數'], factors2: [] },
  reliability: { vars: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'], revItems: ['q3'] },
  efa: { vars: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'] },
  pca: { vars: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'] },
  propTestN: { var: ['地區'] },
  contTables: { rows: ['性別'], cols: ['及格'], layers: [] },
  anovaNP: { deps: ['期中考', '期末考'], group: ['地區'] },
  anovaRMNP: { measures: ['前測', '後測', '追蹤'] },
  corrPart: { vars: ['期中考', '期末考'], controls: ['讀書時數'] },
  logRegMulti: { dep: ['地區'], covs: ['期中考'], factors: ['性別'], covs2: [], factors2: [] },
  logRegOrd: { dep: ['年級'], covs: ['期中考'], factors: ['性別'], covs2: [], factors2: [] },
  mancova: { deps: ['期中考', '期末考'], factors: ['性別'], covs: [] },
  cfa: { f1: ['q1', 'q2', 'q3'], f2: ['q4', 'q5', 'q6'], f3: [], f4: [] },
  propTest2: { vars: ['性別'] },
  contTablesPaired: { rows: ['及格'], cols: ['高分'] },
  logLinear: { factors: ['性別', '及格'], counts: [] },
  clusterKM: { vars: ['期中考', '期末考', '讀書時數'] },
  clusterH: { vars: ['期中考', '期末考', '讀書時數'] },
  stepReg: { dep: ['期末考'], covs: ['期中考', '讀書時數', '前測', '後測'] },
  discrim: { group: ['地區'], vars: ['期中考', '期末考', '讀書時數'] },
  mixed: { dep: ['期末考'], cluster: ['地區'], covs: ['期中考'], factors: ['性別'], slopes: [] },
  survKM: { time: ['讀書時數'], status: ['及格'], group: ['性別'] },
  survCox: { time: ['讀書時數'], status: ['及格'], covs: ['期中考'], factors: ['性別'] },
  chartBuilder: { x: ['地區'], y: ['期中考'], group: ['性別'], panel: [] },
  chartLine: { x: ['地區'], y: ['期中考'], group: ['性別'] },
  chartPie: { x: ['地區'] },
  chartScatMat: { vars: ['期中考', '期末考', '讀書時數'] },
  chartScatter3D: { x: ['期中考'], y: ['讀書時數'], z: ['期末考'], group: ['性別'] },
  chartHist: { x: ['期中考'] },
  chartBar: { x: ['地區'] },
  chartBox: { y: ['期中考'], group: ['地區'] },
  chartScatter: { x: ['期中考'], y: ['期末考'] },
  chartMeans: { y: ['期中考'], group: ['地區'] },
  chartQQ: { x: ['期中考'] },
};

async function run(def: AnalysisDef, o: AnalysisOptions): Promise<RunResult> {
  const built = build(def, o);
  if (built.kind === 'incomplete') throw new Error(built.message);
  return built.kind === 'jmv' ? engine.run(built.req) : engine.chart(built.spec);
}

beforeAll(async () => {
  await engine.init();
  const data = classData();
  const fin = data.find((v) => v.name === '期中考')!.values as (number | null)[];
  data.push({ name: '高分', values: fin.map((x) => (x !== null && x >= 68 ? 1 : 0)), measure: 'nominal', valueLabels: [{ value: 0, label: '不及格' }, { value: 1, label: '及格' }] });
  await engine.sync(payload(data));
});

afterAll(async () => {
  if (process.env.PU_DUMP_STRINGS) fs.writeFileSync(process.env.PU_DUMP_STRINGS, [...strings].sort().join('\n'));
  if (process.env.PU_RECORD_NS) {
    const ns = JSON.parse(await engine.evalString(`local({ f <- tempfile(fileext = '.sav'); haven::write_sav(data.frame(a = 1), f); haven::read_sav(f) }); as.character(jsonlite::toJSON(intersect(loadedNamespaces(), list.files('/home/web_user/rlib'))))`)) as string[];
    fs.writeFileSync(path.resolve(__dirname, '../scripts/rlib-keep.json'), JSON.stringify(ns.sort(), null, 1));
  }
  engine.close();
});

describe('每個分析定義都能執行', () => {
  it('每個定義都有測試用的變數配置', () => {
    for (const def of ANALYSES) expect(SLOTS[def.id], def.id).toBeDefined();
  });

  for (const def of ANALYSES) {
    it(`${def.title}：預設選項`, async () => {
      const o = defaultOptions(def);
      o.slots = SLOTS[def.id];
      const res = await run(def, o);
      expect(res.ok, res.ok ? '' : res.error).toBe(true);
      if (res.ok) {
        collect(res.items);
        expect(tables(res.items).length + images(res.items).length + plots3d(res.items).length).toBeGreaterThan(0);
      }
    });

    it(`${def.title}：全部選項開啟`, async () => {
      const o = defaultOptions(def);
      o.slots = SLOTS[def.id];
      for (const od of def.options) {
        if (od.type === 'bool') o.opts[od.name] = true;
        if (od.type === 'multi') o.opts[od.name] = od.choices.map((c) => c.value);
      }
      if (def.id === 'anova') o.slots = { ...o.slots, covs: ['期中考'] };
      if (def.id === 'anovaOneW') o.opts.phMethod = 'gamesHowell';
      if (def.id === 'propTestN') o.opts.ratio = '1,1,2';
      if (def.fn === null) Object.assign(o.opts, { title: '圖表標題', xlab: '橫軸', ylab: '縱軸' });
      const res = await run(def, o);
      expect(res.ok, res.ok ? '' : res.error).toBe(true);
      if (res.ok) {
        collect(res.items);
        const boolPlots = def.options.some((od) => /plot|hist|box|bar|qq/i.test(od.name));
        // 3D 散佈圖不是 SVG 圖片，而是交給前端繪製的 plot3d 項目
        if (boolPlots || def.fn === null) expect(images(res.items).length + plots3d(res.items).length, '應產生圖表').toBeGreaterThan(0);
        for (const p of plots3d(res.items)) expect(p).toMatchObject({ title: '圖表標題', labels: { x: '橫軸', y: '縱軸' }, drop: true });
        for (const svg of images(res.items)) expect(svg.startsWith('<?xml') || svg.startsWith('<svg')).toBe(true);
      }
    });
  }
});
