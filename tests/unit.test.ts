// 不需要 R 的單元測試：算式、轉換、匯入推斷、專案檔、表格排版。
import { describe, expect, it } from 'vitest';
import { ANALYSES, ANALYSIS_BY_ID, build, defaultOptions, rSyntax } from '../src/analyses/defs';
import { friendlyError } from '../src/analyses/errors';
import { compile } from '../src/data/expr';
import { buildDataset, detectDelimiter, detectEncoding, decodeText, parseDelimited, parseProject, serializeProject, toDelimited } from '../src/data/io';
import { mergeCases, mergeVariables, planCases } from '../src/data/merge';
import { inferColumn, validateName, type Dataset } from '../src/data/model';
import { sampleDataset } from '../src/data/sample';
import { DEFAULT_SETTINGS, Store } from '../src/data/store';
import { evalFilter, evalTransform } from '../src/data/transforms';
import type { RTable } from '../src/engine/types';
import { DEFAULT_FORMAT, formatNumber, sanitizeHtml, tableToHtml, toDisplay } from '../src/results/format';
import { tr } from '../src/results/i18n';
import { formatTick, groupColor, niceAxis, planeEquation, toUnit } from '../src/plot3d/scale';

const ev = (src: string, vars: Record<string, number | string | null> = {}) => compile(src, Object.keys(vars)).eval((n) => vars[n] ?? null);

describe('算式', () => {
  it('四則運算、括號與優先順序', () => {
    expect(ev('1 + 2 * 3')).toBe(7);
    expect(ev('(1 + 2) * 3')).toBe(9);
    expect(ev('2 ^ 3 ^ 2')).toBe(512);
    expect(ev('-2 ^ 2')).toBe(-4);
    expect(ev('10 / 4')).toBe(2.5);
    expect(ev('1 / 0')).toBeNull();
  });
  it('函數', () => {
    expect(ev('MEAN(1, 2, 6)')).toBe(3);
    expect(ev('SUM(a, b)', { a: 1, b: null })).toBe(1);
    expect(ev('MEAN(a, b)', { a: null, b: null })).toBeNull();
    expect(ev('SQRT(16) + ABS(-2) + ROUND(2.567, 1)')).toBeCloseTo(8.6);
    expect(ev('ROUND(2.5)')).toBe(3);
    expect(ev('LN(1)')).toBe(0);
    expect(ev('SQRT(-1)')).toBeNull();
    expect(ev('IF(a > 60, 1, 0)', { a: 70 })).toBe(1);
  });
  it('遺漏值會傳遞', () => {
    expect(ev('a + 1', { a: null })).toBeNull();
    expect(ev('a > 1', { a: null })).toBeNull();
    expect(ev('a > 1 OR b > 1', { a: null, b: 5 })).toBe(true);
    expect(ev('a > 1 AND b > 1', { a: null, b: 0 })).toBe(false);
  });
  it('比較與邏輯，中文變數名稱與全形符號', () => {
    expect(ev('性別 = 1 AND 期中考 >= 60', { 性別: 1, 期中考: 60 })).toBe(true);
    expect(ev('地區 = "北部"', { 地區: '北部' })).toBe(true);
    expect(ev('NOT (a = 1)', { a: 2 })).toBe(true);
    expect(ev('（a ＋ 1）× 2', { a: 2 })).toBe(6);
  });
  it('錯誤訊息為中文', () => {
    expect(() => compile('a +', ['a'])).toThrow('算式不完整');
    expect(() => compile('x + 1', ['a'])).toThrow('找不到變數「x」');
    expect(() => compile('FOO(1)', [])).toThrow('不支援的函數');
    expect(() => compile('(1 + 2', [])).toThrow('缺少右括號');
  });
});

describe('匯入', () => {
  it('推斷類型與測量尺度：數值相異值少於 10 個為名義，其餘為連續，文字為名義', () => {
    expect(inferColumn(['1', '2', '1', '2']).measure).toBe('nominal');
    expect(inferColumn(Array.from({ length: 30 }, (_, i) => String(i * 1.5))).measure).toBe('continuous');
    const t = inferColumn(['a', 'b', '']);
    expect([t.type, t.measure, t.values[2]]).toEqual(['text', 'nominal', null]);
    expect(inferColumn(['2024-01-05', '2024/2/3']).type).toBe('date');
  });
  it('自動偵測 Big5 與分隔符號', () => {
    const big5 = new Uint8Array([0xa9, 0xca, 0xa7, 0x4f, 0x2c, 0xa4, 0xc0, 0xbc, 0xc6]); // 性別,分數
    expect(detectEncoding(big5)).toBe('big5');
    expect(decodeText(big5, 'big5')).toBe('性別,分數');
    expect(detectEncoding(new TextEncoder().encode('性別,分數'))).toBe('utf-8');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(detectDelimiter('a;b\n1;2')).toBe(';');
  });
  it('建立資料集：遺漏值代碼、重複名稱、空白儲存格', () => {
    const rows = parseDelimited('id,score,score,grp\n1,80,1,a\n2,99,2,b\n3,,3,a\n', ',');
    const { ds } = buildDataset(rows, true, {}, [99]);
    expect(ds.vars.map((v) => v.name)).toEqual(['id', 'score', 'score_2', 'grp']);
    expect(ds.vars[1].missing).toEqual([99]);
    expect(ds.vars[0].missing).toEqual([]);
    expect(ds.cols[ds.vars[1].id]).toEqual([80, 99, null]);
    expect(ds.vars[3].type).toBe('text');
  });
  it('超過上限時提示，不靜默截斷', () => {
    const rows = [['x'], ...Array.from({ length: 50_010 }, (_, i) => [String(i)])];
    const res = buildDataset(rows, true);
    expect(res.ds.nrow).toBe(50_000);
    expect(res.warnings[0]).toContain('超過上限');
  });
  it('CSV 匯出再匯入後資料不變', () => {
    const ds = sampleDataset();
    const back = buildDataset(parseDelimited(toDelimited(ds, ','), ','), true).ds;
    expect(back.vars.map((v) => v.name)).toEqual(ds.vars.map((v) => v.name));
    for (let j = 0; j < ds.vars.length; j++) expect(back.cols[back.vars[j].id]).toEqual(ds.cols[ds.vars[j].id]);
  });
  it('變數名稱檢查', () => {
    expect(validateName('成績', ['a'])).toBeNull();
    expect(validateName('a', ['a'])).toContain('已存在');
    expect(validateName('1a', [])).toContain('數字開頭');
    expect(validateName('a b', [])).toContain('空白');
  });
});

describe('資料編輯與轉換', () => {
  const fresh = () => {
    const s = new Store();
    s.replaceDataset(sampleDataset(), 't');
    return s;
  };
  it('編輯、復原、重做（至少 50 步）', () => {
    const s = fresh();
    const id = s.ds.vars[0].id;
    const orig = s.ds.cols[id][0];
    for (let i = 0; i < 60; i++) s.setCells([{ row: 0, id, value: 100 + i }]);
    for (let i = 0; i < 60; i++) s.undo();
    expect(s.ds.cols[id][0]).toBe(orig);
    for (let i = 0; i < 60; i++) s.redo();
    expect(s.ds.cols[id][0]).toBe(159);
  });
  it('貼上超出列數時自動新增列；數值欄拒絕文字', () => {
    const s = fresh();
    const id = s.ds.vars[0].id;
    s.setCells([{ row: 121, id, text: '2' }, { row: 0, id, text: 'abc' }]);
    expect(s.ds.nrow).toBe(122);
    expect(s.ds.cols[id][0]).toBeNull();
    expect(s.ds.cols[s.ds.vars[1].id].length).toBe(122);
  });
  it('計算變數以規則保存，來源變動時自動重算', () => {
    const s = fresh();
    expect(s.setTransformVariable(null, '平均', { kind: 'compute', expr: '(前測 + 後測) / 2' })).toBeNull();
    const v = s.varByName('平均')!;
    const a = s.varByName('前測')!, b = s.varByName('後測')!;
    expect(s.ds.cols[v.id][0]).toBe(((s.ds.cols[a.id][0] as number) + (s.ds.cols[b.id][0] as number)) / 2);
    s.setCells([{ row: 0, id: a.id, value: 0 }, { row: 0, id: b.id, value: 10 }]);
    expect(s.ds.cols[v.id][0]).toBe(5);
    expect(s.setTransformVariable(null, '壞', { kind: 'compute', expr: '不存在 + 1' })).toContain('找不到變數');
  });
  it('使用者定義遺漏值在計算時視為遺漏', () => {
    const s = fresh();
    s.setTransformVariable(null, 'x', { kind: 'compute', expr: '期末考 + 0' });
    const fin = s.varByName('期末考')!;
    const row = s.ds.cols[fin.id].indexOf(999);
    expect(row).toBeGreaterThanOrEqual(0);
    expect(s.ds.cols[s.varByName('x')!.id][row]).toBeNull();
  });
  it('重新編碼：單一值、範圍、遺漏值、其他所有值', () => {
    const s = fresh();
    const src = s.varByName('期中考')!;
    const out = evalTransform(
      {
        kind: 'recode',
        source: src.id,
        rules: [
          { from: { kind: 'else' }, to: 1, toKind: 'value' },
          { from: { kind: 'range', lo: 60, hi: null }, to: 2, toKind: 'value' },
          { from: { kind: 'missing' }, to: -9, toKind: 'value' },
        ],
      },
      s.ds,
      s.ds.cols,
    );
    s.ds.cols[src.id].forEach((x, i) => expect(out[i]).toBe(x === null ? -9 : (x as number) >= 60 ? 2 : 1));
  });
  it('反向計分', () => {
    const s = fresh();
    const q3 = s.varByName('q3')!;
    s.setTransformVariable(null, 'q3_R', { kind: 'reverse', source: q3.id, min: 1, max: 5 });
    const r = s.varByName('q3_R')!;
    s.ds.cols[q3.id].forEach((x, i) => expect(s.ds.cols[r.id][i]).toBe(6 - (x as number)));
  });
  it('篩選：未選取者保留在資料中', () => {
    const s = fresh();
    expect(s.setFilter({ expr: '地區 = "北部" AND 性別 = 1', enabled: true })).toBeNull();
    expect(s.ds.nrow).toBe(120);
    expect(s.selectedCount).toBe(evalFilter('地區 = "北部" AND 性別 = 1', s.ds).filter(Boolean).length);
    expect(s.selectedCount).toBeLessThan(120);
    expect(s.setFilter({ expr: '地區 =', enabled: true })).toBeTruthy();
  });
  it('多變數排序（穩定、遺漏值在最後）', () => {
    const s = fresh();
    const g = s.varByName('性別')!, m = s.varByName('期中考')!;
    s.sortBy([{ id: g.id, desc: false }, { id: m.id, desc: true }]);
    const gs = s.ds.cols[g.id] as number[], ms = s.ds.cols[m.id] as (number | null)[];
    for (let i = 1; i < 120; i++) {
      expect(gs[i]).toBeGreaterThanOrEqual(gs[i - 1]);
      if (gs[i] === gs[i - 1] && ms[i] !== null) expect(ms[i - 1]).not.toBeNull();
      if (gs[i] === gs[i - 1] && ms[i] !== null && ms[i - 1] !== null) expect(ms[i]!).toBeLessThanOrEqual(ms[i - 1]!);
    }
  });
  it('改名與刪除變數會同步更新分析設定', () => {
    const s = fresh();
    s.addAnalysis('ttestIS');
    const b = s.blocks[0];
    s.updateOptions(b.id, (o) => {
      o.slots.vars = ['期中考', '期末考'];
      o.slots.group = ['性別'];
    });
    s.updateVariable(s.varByName('期中考')!.id, { name: 'midterm' });
    s.deleteVariable(s.varByName('期末考')!.id);
    const blk = s.blocks[0];
    expect(blk.kind === 'analysis' && blk.options.slots.vars).toEqual(['midterm']);
  });
});

describe('合併檔案', () => {
  const mk = (cols: Record<string, (number | string | null)[]>): Dataset => buildDataset([Object.keys(cols), ...Object.values(cols)[0].map((_, i) => Object.values(cols).map((c) => c[i]))], true).ds;
  const col = (ds: Dataset, name: string) => ds.cols[ds.vars.find((v) => v.name === name)!.id];

  it('新增觀察值：以名稱配對，缺少的變數補遺漏值', () => {
    const a = mk({ id: [1, 2], score: [80, 90], cls: ['甲', '甲'] });
    const b = mk({ id: [3, 4, 5], score: [70, 60, 50], note: ['x', 'y', 'z'] });
    expect(planCases(a, b)).toEqual({ paired: ['id', 'score'], onlyActive: ['cls'], onlyOther: ['note'], conflicts: [] });
    const r = mergeCases(a, b);
    if ('error' in r) throw new Error(r.error);
    expect(r.ds.nrow).toBe(5);
    expect(r.ds.vars.map((v) => v.name)).toEqual(['id', 'score', 'cls', 'note']);
    expect(col(r.ds, 'score')).toEqual([80, 90, 70, 60, 50]);
    expect(col(r.ds, 'cls')).toEqual(['甲', '甲', null, null, null]);
    expect(col(r.ds, 'note')).toEqual([null, null, 'x', 'y', 'z']);
    expect(a.nrow).toBe(2); // 不修改原資料集
  });
  it('新增觀察值：數值與文字同名時拒絕', () => {
    const r = mergeCases(mk({ id: [1, 2] }), mk({ id: ['a', 'b'] }));
    expect('error' in r && r.error).toContain('無法合併');
  });
  it('新增變數：依索引鍵配對（多對一、找不到對應、名稱重複的變數略過）', () => {
    const a = mk({ id: [3, 1, 2, 1, 9], score: [1, 2, 3, 4, 5] });
    const b = mk({ id: [1, 2, 3, 4], post: [10, 20, 30, 40], score: [0, 0, 0, 0] });
    const r = mergeVariables(a, b, ['id'], false);
    if ('error' in r) throw new Error(r.error);
    expect(r).toMatchObject({ added: ['post'], skipped: ['score'], matched: 4, unmatched: 1, appended: 0 });
    expect(col(r.ds, 'post')).toEqual([30, 10, 20, 10, null]);
    expect(col(r.ds, 'score')).toEqual([1, 2, 3, 4, 5]);
    const r2 = mergeVariables(a, b, ['id'], true);
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.appended).toBe(1);
    expect(col(r2.ds, 'id')).toEqual([3, 1, 2, 1, 9, 4]);
    expect(col(r2.ds, 'post')).toEqual([30, 10, 20, 10, null, 40]);
    expect(col(r2.ds, 'score')).toEqual([1, 2, 3, 4, 5, null]);
  });
  it('新增變數：另一個檔案的索引鍵重複時拒絕；依列順序時補遺漏值', () => {
    const a = mk({ id: [1, 2, 3] });
    const dup = mergeVariables(a, mk({ id: [1, 1], x: [5, 6] }), ['id'], false);
    expect('error' in dup && dup.error).toContain('重複');
    const r = mergeVariables(a, mk({ x: [5, 6] }), [], false);
    if ('error' in r) throw new Error(r.error);
    expect(col(r.ds, 'x')).toEqual([5, 6, null]);
    const none = mergeVariables(a, mk({ id: [7, 8, 9] }), [], false);
    expect('error' in none && none.error).toContain('沒有可新增的變數');
  });
  it('經由 Store 合併可以復原，規則變數會重算', () => {
    const s = new Store();
    s.replaceDataset(mk({ id: [1, 2], a: [1, 2] }), 't');
    s.setTransformVariable(null, '兩倍', { kind: 'compute', expr: 'a * 2' });
    expect(s.addCases(mk({ id: [3], a: [5] }))).toBeNull();
    expect(s.ds.cols[s.varByName('兩倍')!.id]).toEqual([2, 4, 10]);
    expect(s.addVariables(mk({ id: [1, 2, 3], b: [7, 8, 9] }), ['id'], false)).toBeNull();
    expect(s.ds.cols[s.varByName('b')!.id]).toEqual([7, 8, 9]);
    s.undo();
    s.undo();
    expect(s.ds.nrow).toBe(2);
    expect(s.varByName('b')).toBeUndefined();
  });
});

describe('分割檔案與加權觀察值', () => {
  it('設定可復原；變數刪除或改成文字時自動解除；存入專案檔', () => {
    const s = new Store();
    s.replaceDataset(sampleDataset(), 't');
    const g = s.varByName('性別')!, w = s.varByName('年級')!, t = s.varByName('地區')!;
    expect(s.setWeight(t.id)).toContain('數值');
    expect(s.setSplit([g.id])).toBeNull();
    expect(s.setWeight(w.id)).toBeNull();
    expect([s.splitNames, s.weightName]).toEqual([['性別'], '年級']);
    const p = parseProject(serializeProject({ ds: s.ds, filter: s.filter, blocks: s.blocks, settings: s.settings, split: s.split, weight: s.weight }, 'test'));
    const s2 = new Store();
    s2.loadProject(p, 't');
    expect([s2.splitNames, s2.weightName]).toEqual([['性別'], '年級']);
    s.updateVariable(w.id, { type: 'text' });
    expect(s.weight).toBeNull();
    s.undo();
    expect(s.weightName).toBe('年級');
    s.deleteVariable(g.id);
    expect(s.split).toEqual([]);
    s.undo();
    expect(s.splitNames).toEqual(['性別']);
    s.undo();
    s.undo();
    expect([s.split, s.weight]).toEqual([[], null]);
  });
  it('舊版專案檔沒有分割與加權設定', () => {
    const ds: Dataset = { vars: [], cols: {}, nrow: 0 };
    const raw = JSON.parse(serializeProject({ ds, filter: { expr: '', enabled: false }, blocks: [], settings: DEFAULT_SETTINGS }, 't'));
    delete raw.split;
    delete raw.weight;
    expect(parseProject(JSON.stringify(raw))).toMatchObject({ split: [], weight: null });
  });
});

describe('專案檔', () => {
  it('儲存後重新開啟，資料、規則、分析設定與結果一致', () => {
    const s = new Store();
    s.replaceDataset(sampleDataset(), 't');
    s.setTransformVariable(null, '總分', { kind: 'compute', expr: 'SUM(q1, q2)' });
    s.setFilter({ expr: '性別 = 1', enabled: true });
    s.addAnalysis('ttestIS');
    const fake = { ok: true as const, n: 5, items: [], warnings: [] };
    s.blocks = s.blocks.map((b) => (b.kind === 'analysis' ? { ...b, result: fake } : b));
    const json = serializeProject({ ds: s.ds, filter: s.filter, blocks: s.blocks, settings: s.settings }, 'test');
    const p = parseProject(json);
    expect(p.ds).toEqual(JSON.parse(JSON.stringify(s.ds)));
    expect(p.filter).toEqual(s.filter);
    expect(p.blocks[0]).toMatchObject({ defId: 'ttestIS', result: fake });
    const s2 = new Store();
    s2.loadProject(p, 't');
    expect(s2.selectedCount).toBe(s.selectedCount);
    expect(s2.varByName('總分')!.transform).toEqual({ kind: 'compute', expr: 'SUM(q1, q2)' });
  });
  it('拒絕較新版本與非專案檔', () => {
    const ds: Dataset = { vars: [], cols: {}, nrow: 0 };
    const ok = JSON.parse(serializeProject({ ds, filter: { expr: '', enabled: false }, blocks: [], settings: DEFAULT_SETTINGS }, 't'));
    expect(ok.version).toBe(2);
    expect(() => parseProject(JSON.stringify({ ...ok, version: 99 }))).toThrow('較新版');
    expect(() => parseProject('{"a":1}')).toThrow('不是本系統的專案檔');
    expect(() => parseProject('xx')).toThrow('損毀');
  });
});

describe('分析定義', () => {
  it('未指定變數時回報缺少的欄位', () => {
    for (const def of ANALYSES) {
      const b = build(def, defaultOptions(def));
      expect(b.kind, def.id).toBe('incomplete');
    }
  });
  it('產生 R 語法', () => {
    const def = ANALYSIS_BY_ID.ttestIS;
    const o = defaultOptions(def);
    o.slots = { vars: ['期中考'], group: ['性別'] };
    const syn = rSyntax(def, o)!;
    expect(syn).toContain('jmv::ttestIS(');
    expect(syn).toContain('vars = "期中考"');
    expect(syn).toContain('welchs = TRUE');
  });
  it('集群分析：非 jmv 的分析帶 pkg，並產生一般的 R 語法', () => {
    const def = ANALYSIS_BY_ID.clusterKM;
    const o = defaultOptions(def);
    o.slots = { vars: ['期中考', '期末考'] };
    o.opts.standardize = true;
    const built = build(def, o);
    expect(built).toMatchObject({ kind: 'jmv', req: { fn: 'kmeans', pkg: 'pu', args: { k: 3, vars: ['期中考', '期末考'] } } });
    const syn = rSyntax(def, o)!;
    expect(syn).toContain('kmeans(x, centers = 3');
    expect(syn).toContain('x <- scale(x)');
    expect(syn).not.toContain('jmv::');
    expect(rSyntax(ANALYSIS_BY_ID.clusterH, { slots: { vars: ['a', 'b'] }, opts: { method: 'ward', k: 2 } })).toContain('method = "ward.D"');
  });
  it('錯誤訊息轉為中文', () => {
    expect(friendlyError("Grouping variable '地區' must have exactly 2 levels").message).toBe('分組變數「地區」必須恰好有兩個組別');
    expect(friendlyError('something odd').message).toBe('分析無法完成');
  });
});

describe('結果排版', () => {
  const col = (name: string, extra: Partial<RTable['columns'][0]> = {}) => ({ name, title: name, superTitle: null, type: 'number', format: '', combineBelow: false, ...extra });
  it('數字格式：p < .001、去掉前導零、整數自由度', () => {
    const p = col('p', { format: 'zto,pvalue' });
    expect(formatNumber(0.00004, p, DEFAULT_FORMAT)).toBe('< .001');
    expect(formatNumber(0.0321, p, DEFAULT_FORMAT)).toBe('.032');
    expect(formatNumber(0.0321, p, { ...DEFAULT_FORMAT, pDecimals: 4 })).toBe('.0321');
    expect(formatNumber(1.23456, col('t'), DEFAULT_FORMAT)).toBe('1.23');
    expect(formatNumber(-0.5, col('t'), { ...DEFAULT_FORMAT, decimals: 3 })).toBe('-0.500');
    expect(formatNumber(18, col('df'), DEFAULT_FORMAT)).toBe('18');
    expect(formatNumber(17.776, col('df'), DEFAULT_FORMAT)).toBe('17.78');
    expect(formatNumber(113, col('期中考[n]'), DEFAULT_FORMAT)).toBe('113');
    expect(formatNumber(0.25, col('x', { format: 'pc' }), DEFAULT_FORMAT)).toBe('25.0 %');
  });
  it('折疊欄展開成多列，合併重複的變數名稱，套用翻譯與變數標籤', () => {
    const t: RTable = {
      type: 'table',
      name: 'ttest',
      title: 'Independent Samples T-Test',
      columns: [
        col('var[stud]', { type: 'text', title: '', combineBelow: true }),
        col('name[stud]', { type: 'text', title: '' }),
        col('stat[stud]', { title: 'Statistic' }),
        col('p[stud]', { title: 'p', format: 'zto,pvalue' }),
        col('var[welc]', { type: 'text', title: '', combineBelow: true }),
        col('name[welc]', { type: 'text', title: '' }),
        col('stat[welc]', { title: 'Statistic' }),
        col('p[welc]', { title: 'p', format: 'zto,pvalue' }),
      ],
      rows: [[{ v: 'mid' }, { v: "Student's t" }, { v: -1.8608 }, { v: 0.07919 }, { v: 'mid' }, { v: "Welch's t" }, { v: -1.8608 }, { v: 0.07939, fn: ['A note'] }]],
      notes: ['Hₐ μ <sub>a</sub> ≠ μ <sub>b</sub><script>x</script>'],
    };
    const d = toDisplay(t, DEFAULT_FORMAT, { mid: '期中考成績' });
    expect(d.title).toBe('獨立樣本 t 檢定');
    expect(d.head[0].map((h) => h.text)).toEqual(['', '', '統計量', 'p']);
    expect(d.body.map((r) => r.map((c) => c.text))).toEqual([
      ['期中考成績', "Student's t", '-1.86', '.079'],
      ['', "Welch's t", '-1.86', '.079'],
    ]);
    expect(d.body[1][3].sup).toBe('a');
    expect(d.notes.join('|')).toContain('<sub>a</sub>');
    expect(d.notes.join('|')).not.toContain('<script>');
    const html = tableToHtml(d);
    expect(html).toContain('border-top:1.5pt solid #000');
    expect(html).toContain('text-align:right');
    expect(html).not.toContain('border-left');
  });
  it('HTML 只保留安全的標籤', () => {
    expect(sanitizeHtml('<b>a</b><img src=x onerror=1>')).toBe('<b>a</b>&lt;img src=x onerror=1&gt;');
  });
  it('術語語言', () => {
    expect(tr('Mean', 'zh')).toBe('平均數');
    expect(tr('Mean', 'both')).toBe('平均數 Mean');
    expect(tr('Mean', 'en')).toBe('Mean');
    expect(tr('ANOVA - 成績', 'zh')).toBe('變異數分析 - 成績');
    expect(tr('未知字串', 'zh')).toBe('未知字串');
  });
});

describe('日期函數', () => {
  it('YEAR / MONTH / DAY / WEEKDAY / DATEDIFF / DATE', async () => {
    const { compile } = await import('../src/data/expr');
    const row = (n: string) => ({ a: '2026-03-01', b: '2026/2/27', bad: '2026-02-30' })[n] ?? null;
    const ev = (s: string) => compile(s, ['a', 'b', 'bad']).eval(row);
    expect(ev('YEAR(a)')).toBe(2026);
    expect(ev('MONTH(b)')).toBe(2);
    expect(ev('DAY(b)')).toBe(27);
    expect(ev('WEEKDAY(a)')).toBe(7); // 2026-03-01 是星期日
    expect(ev('WEEKDAY("2026-12-09")')).toBe(3);
    expect(ev('DATEDIFF(a, b)')).toBe(2);
    expect(ev('DATE(2026, 3, 1)')).toBe('2026-03-01');
    expect(ev('YEAR(bad)')).toBeNull();
    expect(ev('DATE(2026, 2, 30)')).toBeNull();
  });
});

describe('3D 散佈圖', () => {
  it('座標軸刻度取整齊的間距，範圍向外擴到刻度上', () => {
    expect(niceAxis(3, 97)).toMatchObject({ min: 0, max: 100, ticks: [0, 20, 40, 60, 80, 100], decimals: 0 });
    expect(niceAxis(0.12, 0.88).ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceAxis(0.12, 0.88).decimals).toBe(1);
    expect(niceAxis(-4.2, 3.1).ticks).toEqual([-6, -4, -2, 0, 2, 4]);
    // 所有數值相同、或不是有限值時也要有可用的範圍
    const flat = niceAxis(5, 5);
    expect(flat.min).toBeLessThan(5);
    expect(flat.max).toBeGreaterThan(5);
    expect(niceAxis(NaN, 1).ticks.length).toBeGreaterThan(1);
    expect(niceAxis(0, 0).max).toBeGreaterThan(0);
    const a = niceAxis(10, 50);
    expect(toUnit(a.min, a)).toBe(-1);
    expect(toUnit(a.max, a)).toBe(1);
    expect(formatTick(0.30000000000000004, 1)).toBe('0.3');
    expect(formatTick(-0.0001, 1)).toBe('0.0');
  });

  it('分組顏色與迴歸平面方程式', () => {
    expect(groupColor(0, true)).toBe('#4477AA');
    expect(groupColor(8, true)).toBe('#4477AA');
    expect(groupColor(null, true)).not.toBe(groupColor(0, true));
    expect(groupColor(3, false)).toBe(groupColor(undefined, false));
    expect(planeEquation({ b0: 12.345, b1: -0.5, b2: 2 }, { x: 'x', y: 'y', z: 'z' })).toBe('z = 12.35 − 0.500·x + 2.00·y');
  });

  it('需要三個不同的數值變數；選項轉成圖表規格', () => {
    const def = ANALYSIS_BY_ID.chartScatter3D;
    expect(def.slots.slice(0, 3).every((s) => s.numericOnly && !s.optional)).toBe(true);
    const o = defaultOptions(def);
    expect(build(def, o).kind).toBe('incomplete');
    o.slots = { x: ['a'], y: ['b'], z: ['a'], group: [] };
    expect(build(def, o).kind).toBe('incomplete');
    o.slots = { x: ['a'], y: ['b'], z: ['c'], group: ['g'] };
    Object.assign(o.opts, { plane: true, size: 200, zlab: ' 高度 ', title: '標題' });
    const built = build(def, o);
    expect(built).toMatchObject({ kind: 'chart', spec: { kind: 'scatter3d', x: 'a', y: 'b', z: 'c', group: 'g', plane: true, drop: false, size: 2, zlab: '高度', title: '標題' } });
    // 不套用 2D 圖表編輯器的外觀設定（配色、座標軸範圍等）
    expect(def.options.some((od) => od.name === 'palette')).toBe(false);
    expect(def.options.some((od) => od.name === 'zlab')).toBe(true);
  });
});
