// SPSS 語法解析、語法執行，以及不需要 R 的 Store 行為（分割模式、引擎重試）。
import { describe, expect, it } from 'vitest';
import { ANALYSIS_BY_ID, build, rSyntax } from '../src/analyses/defs';
import { parseProject, serializeProject } from '../src/data/io';
import { sampleDataset } from '../src/data/sample';
import { Store, type AnalysisBlock } from '../src/data/store';
import type { ComputeEngine, EngineInfo, RTable } from '../src/engine/types';
import { DEFAULT_FORMAT, toDisplay } from '../src/results/format';
import { runSyntax } from '../src/syntax/run';
import { parseSyntax, splitCommands, translateExpr, type Action, type VarInfo } from '../src/syntax/spss';

const store = () => {
  const s = new Store();
  s.replaceDataset(sampleDataset(), 't');
  return s;
};
const info = (s: Store): VarInfo[] => s.ds.vars.map((v) => ({ name: v.name, numeric: v.type === 'numeric', nominal: v.measure === 'nominal' }));
const VARS = info(store());
const one = (src: string) => {
  const cmds = parseSyntax(src, VARS);
  expect(cmds.length).toBe(1);
  if (cmds[0].error) throw new Error(cmds[0].error);
  return cmds[0];
};
const an = (a: Action) => {
  if (a.t !== 'analysis') throw new Error('not an analysis: ' + a.t);
  return a;
};

describe('SPSS 語法：切分指令', () => {
  it('以行尾的句點或空白行結束；註解略過；記錄起始行', () => {
    const cmds = splitCommands('* 註解.\nFREQUENCIES VARIABLES=性別.\n\nT-TEST GROUPS=性別(1 2)\n  /VARIABLES=期末考.\nCOMMENT 另一種註解.\nEXECUTE.');
    expect(cmds.map((c) => c.line)).toEqual([2, 4, 7]);
    expect(cmds[1].text).toContain('/VARIABLES=期末考');
    expect(cmds[1].text.endsWith('.')).toBe(false);
  });
  it('小數點不會被當成指令結尾', () => {
    expect(splitCommands('REGRESSION /CRITERIA=PIN(.05) POUT(.10)\n /DEPENDENT 期末考 /METHOD=STEPWISE 期中考 前測.').length).toBe(1);
  });
});

describe('SPSS 語法：分析指令', () => {
  it('FREQUENCIES、DESCRIPTIVES', () => {
    expect(an(one('FREQUENCIES VARIABLES=性別 年級 /BARCHART.').actions[0])).toMatchObject({ defId: 'frequencies', slots: { vars: ['性別', '年級'] }, opts: { bar: true } });
    const d = an(one('DESCRIPTIVES VARIABLES=期中考 TO 讀書時數 /STATISTICS=MEAN STDDEV SKEWNESS.').actions[0]);
    expect(d.slots.vars).toEqual(['期中考', '期末考', '讀書時數']);
    expect(d.opts).toMatchObject({ mean: true, sd: true, skew: true, min: false, kurt: false });
  });
  it('T-TEST 的三種形式', () => {
    expect(an(one('T-TEST GROUPS=性別(1 2) /VARIABLES=期末考 /CRITERIA=CI(.99).').actions[0])).toMatchObject({ defId: 'ttestIS', slots: { vars: ['期末考'], group: ['性別'] }, opts: { ciWidth: 99 } });
    expect(an(one('T-TEST PAIRS=前測 WITH 後測 (PAIRED).').actions[0])).toMatchObject({ defId: 'ttestPS', slots: { pairs: [{ i1: '前測', i2: '後測' }] } });
    expect(an(one('T-TEST /TESTVAL=60 /VARIABLES=期中考.').actions[0])).toMatchObject({ defId: 'ttestOneS', opts: { testValue: 60 } });
  });
  it('ONEWAY 的事後比較', () => {
    const a = an(one('ONEWAY 期末考 BY 年級 /POSTHOC=TUKEY SCHEFFE LSD BONFERRONI ALPHA(0.05) /STATISTICS DESCRIPTIVES HOMOGENEITY.').actions[0]);
    expect(a).toMatchObject({ defId: 'anovaOneW', slots: { deps: ['期末考'], group: ['年級'] }, opts: { phMethod: 'tukey', phExtra: ['lsd', 'bonferroni', 'scheffe'], desc: true, eqv: true } });
  });
  it('REGRESSION：強迫進入、階層與逐步', () => {
    expect(an(one('REGRESSION /DEPENDENT 期末考 /METHOD=ENTER 期中考 性別 /METHOD=ENTER 讀書時數.').actions[0])).toMatchObject({
      defId: 'linReg',
      slots: { dep: ['期末考'], covs: ['期中考'], factors: ['性別'], covs2: ['讀書時數'] },
    });
    expect(an(one('REGRESSION /STATISTICS COEFF COLLIN /CRITERIA=PIN(.05) POUT(.10) /DEPENDENT 期末考 /METHOD=STEPWISE 期中考 讀書時數 前測.').actions[0])).toMatchObject({
      defId: 'stepReg',
      slots: { dep: ['期末考'], covs: ['期中考', '讀書時數', '前測'] },
      opts: { method: 'stepwise', pin: 0.05, pout: 0.1, collin: true },
    });
  });
  it('CROSSTABS、CORRELATIONS、NONPAR CORR、RELIABILITY', () => {
    expect(an(one('CROSSTABS /TABLES=性別 BY 及格 /STATISTICS=CHISQ PHI /CELLS=COUNT ROW.').actions[0])).toMatchObject({ defId: 'contTables', slots: { rows: ['性別'], cols: ['及格'] }, opts: { chiSq: true, phiCra: true, pcRow: true, pcCol: false } });
    expect(an(one('CORRELATIONS /VARIABLES=期中考 期末考.').actions[0]).defId).toBe('corrMatrix');
    expect(an(one('NONPAR CORR /VARIABLES=q1 q2 /PRINT=SPEARMAN.').actions[0]).opts).toMatchObject({ pearson: false, spearman: true, kendall: false });
    expect(an(one('RELIABILITY /VARIABLES=q1 TO q6 /MODEL=ALPHA.').actions[0]).slots.vars).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6']);
  });
  it('集群、區別、因素、存活、混合模型', () => {
    expect(an(one('QUICK CLUSTER 期中考 期末考 /CRITERIA=CLUSTER(4) MXITER(20) /PRINT INITIAL ANOVA.').actions[0])).toMatchObject({ defId: 'clusterKM', opts: { k: 4, maxit: 20, init: 'spss', initial: true, anova: true } });
    expect(an(one('CLUSTER 期中考 期末考 /METHOD WARD /MEASURE=SEUCLID /SAVE CLUSTER(3).').actions[0])).toMatchObject({ defId: 'clusterH', opts: { method: 'ward', measure: 'seuclid', k: 3 } });
    expect(an(one('DISCRIMINANT /GROUPS=地區(1 3) /VARIABLES=期中考 期末考 /PRIORS SIZE.').actions[0])).toMatchObject({ defId: 'discrim', slots: { group: ['地區'] }, opts: { prior: 'size' } });
    expect(an(one('FACTOR /VARIABLES q1 TO q6 /EXTRACTION PAF /ROTATION PROMAX /CRITERIA FACTORS(2).').actions[0])).toMatchObject({ defId: 'efa', opts: { rotation: 'promax', nFactorMethod: 'fixed', nFactors: 2 } });
    expect(an(one('FACTOR /VARIABLES q1 TO q6 /EXTRACTION PC /ROTATION VARIMAX.').actions[0]).defId).toBe('pca');
    expect(an(one('KM 讀書時數 BY 性別 /STATUS=及格(1) /TEST LOGRANK BRESLOW.').actions[0])).toMatchObject({ defId: 'survKM', slots: { time: ['讀書時數'], status: ['及格'], group: ['性別'] }, opts: { event: 1, tests: ['logrank', 'breslow'] } });
    expect(an(one('COXREG 讀書時數 /STATUS=及格(1) /METHOD=ENTER 期中考 性別.').actions[0])).toMatchObject({ defId: 'survCox', slots: { covs: ['期中考'], factors: ['性別'] } });
    expect(an(one('MIXED 期末考 BY 性別 WITH 期中考 /RANDOM=INTERCEPT | SUBJECT(地區).').actions[0])).toMatchObject({ defId: 'mixed', slots: { dep: ['期末考'], cluster: ['地區'], covs: ['期中考'], factors: ['性別'] } });
  });
  it('GRAPH 與 NPAR TESTS', () => {
    expect(an(one('GRAPH /HISTOGRAM(NORMAL)=期末考.').actions[0])).toMatchObject({ defId: 'chartHist', opts: { density: true, normal: true } });
    expect(an(one('GRAPH /SCATTERPLOT(XYZ)=期中考 WITH 讀書時數 WITH 期末考 BY 性別.').actions[0])).toMatchObject({ defId: 'chartScatter3D', slots: { x: ['期中考'], y: ['讀書時數'], z: ['期末考'], group: ['性別'] } });
    expect(an(one('GRAPH /SCATTERPLOT(BIVAR)=期中考 WITH 期末考 BY 性別.').actions[0])).toMatchObject({ defId: 'chartScatter', slots: { x: ['期中考'], y: ['期末考'], group: ['性別'] } });
    expect(an(one('GRAPH /BAR(GROUPED)=MEAN(期末考) BY 地區 BY 性別.').actions[0])).toMatchObject({ defId: 'chartBar', slots: { x: ['地區'], y: ['期末考'], group: ['性別'] }, opts: { stat: 'mean' } });
    expect(an(one('GRAPH /PIE=COUNT BY 地區.').actions[0]).defId).toBe('chartPie');
    expect(one('NPAR TESTS /K-W=期末考 BY 年級(1 4) /FRIEDMAN=前測 後測 追蹤.').actions.map((a) => an(a).defId)).toEqual(['anovaNP', 'anovaRMNP']);
  });
  it('每個解析出的分析都能組出可執行的請求', () => {
    const src = [
      'FREQUENCIES VARIABLES=性別.',
      'ONEWAY 期末考 BY 年級 /POSTHOC=SCHEFFE.',
      'REGRESSION /DEPENDENT 期末考 /METHOD=BACKWARD 期中考 讀書時數 前測.',
      'KM 讀書時數 /STATUS=及格(1).',
      'GRAPH /LINE(SIMPLE)=MEAN(期末考) BY 年級.',
      'UNIANOVA 期末考 BY 性別 年級 WITH 期中考 /POSTHOC=年級(SCHEFFE).',
    ].join('\n');
    for (const c of parseSyntax(src, VARS)) {
      expect(c.error, c.head).toBeUndefined();
      for (const a of c.actions) {
        const x = an(a);
        const def = ANALYSIS_BY_ID[x.defId];
        const s = store();
        const id = s.addAnalysisWith(x.defId, x.slots, x.opts);
        expect(build(def, (s.block(id) as AnalysisBlock).options).kind, c.head).not.toBe('incomplete');
      }
    }
  });
});

describe('SPSS 語法：資料指令與錯誤', () => {
  it('SPLIT FILE、WEIGHT、FILTER、SORT CASES', () => {
    expect(one('SPLIT FILE LAYERED BY 性別.').actions[0]).toEqual({ t: 'split', vars: ['性別'], mode: 'compare' });
    expect(one('SPLIT FILE SEPARATE BY 性別 年級.').actions[0]).toEqual({ t: 'split', vars: ['性別', '年級'], mode: 'separate' });
    expect(one('SPLIT FILE OFF.').actions[0]).toEqual({ t: 'split', vars: [], mode: 'separate' });
    expect(one('WEIGHT BY 讀書時數.').actions[0]).toEqual({ t: 'weight', name: '讀書時數' });
    expect(one('WEIGHT OFF.').actions[0]).toEqual({ t: 'weight', name: null });
    expect(one('USE ALL.').actions[0]).toEqual({ t: 'filter', expr: null });
    expect(one('SORT CASES BY 年級 (D) 期末考.').actions[0]).toEqual({ t: 'sort', keys: [{ name: '年級', desc: true }, { name: '期末考', desc: false }] });
  });
  it('COMPUTE、SELECT IF、IF：運算式轉成本系統的算式', () => {
    expect(translateExpr('a GE 60 AND b NE 1')).toBe('a >= 60 AND b <> 1');
    expect(translateExpr('RND(x ** 2) + SYSMIS(y)')).toBe('ROUND(x ^ 2) + MISSING(y)');
    expect(translateExpr("name EQ 'GE'")).toBe("name = 'GE'");
    expect(one('COMPUTE 總分 = 期中考 + 期末考.').actions[0]).toEqual({ t: 'compute', name: '總分', expr: '期中考 + 期末考' });
    expect(one('SELECT IF (性別 EQ 1 AND 期末考 GE 60).').actions[0]).toEqual({ t: 'filter', and: true, expr: '(性別 = 1 AND 期末考 >= 60)' });
    expect(one('IF (期末考 GE 60) 通過 = 1.').actions[0]).toEqual({ t: 'compute', name: '通過', expr: '1', cond: '期末考 >= 60' });
  });
  it('RECODE 的各種規則', () => {
    const a = one('RECODE q1 q2 (1=5) (2=4) (3 THRU HI=1) (MISSING=SYSMIS) (ELSE=COPY) INTO r1 r2.').actions[0];
    if (a.t !== 'recode') throw new Error('not recode');
    expect(a.sources).toEqual(['q1', 'q2']);
    expect(a.into).toEqual(['r1', 'r2']);
    expect(a.rules).toEqual([
      { from: { kind: 'value', value: 1 }, to: 5, toKind: 'value' },
      { from: { kind: 'value', value: 2 }, to: 4, toKind: 'value' },
      { from: { kind: 'range', lo: 3, hi: null }, to: 1, toKind: 'value' },
      { from: { kind: 'missing' }, to: null, toKind: 'missing' },
      { from: { kind: 'else' }, to: 'copy', toKind: 'copy' },
    ]);
  });
  it('看得懂的錯誤訊息', () => {
    const errs = parseSyntax('FREQUENCIES VARIABLES=不存在.\nGLM y BY x.\nT-TEST /VARIABLES=期末考.\nVALUE LABELS 性別 1 "男".', VARS).map((c) => c.error);
    expect(errs[0]).toContain('找不到變數「不存在」');
    expect(errs[1]).toContain('不支援的指令「GLM」');
    expect(errs[2]).toContain('GROUPS、PAIRS 或 TESTVAL');
    expect(errs[3]).toContain('變數檢視');
  });
  it('變數名稱不分大小寫', () => {
    expect(an(one('freq variables=Q1 q2.').actions[0]).slots.vars).toEqual(['q1', 'q2']);
  });
});

describe('SPSS 語法：執行', () => {
  it('依序套用資料設定並加入分析；失敗的指令不影響其他指令', async () => {
    const s = store();
    const log = await runSyntax(
      ['COMPUTE 總分 = 期中考 + 期末考.', 'RECODE q1 (1=5)(2=4)(3=3)(4=2)(5=1) INTO q1r.', 'SPLIT FILE LAYERED BY 性別.', 'WEIGHT BY 不存在.', 'DESCRIPTIVES VARIABLES=總分 q1r.', 'TITLE "期末報告".'].join('\n'),
      s,
    );
    expect(log.filter((m) => m.kind === 'error').map((m) => m.line)).toEqual([4]);
    expect(s.varByName('總分')?.transform).toEqual({ kind: 'compute', expr: '期中考 + 期末考' });
    const mid = s.ds.cols[s.varByName('期中考')!.id], fin = s.ds.cols[s.varByName('期末考')!.id];
    const i = mid.findIndex((x, j) => x !== null && fin[j] !== null);
    expect(s.ds.cols[s.varByName('總分')!.id][i]).toBe((mid[i] as number) + (fin[i] as number));
    expect(s.varByName('q1r')?.transform?.kind).toBe('recode');
    expect(s.splitNames).toEqual(['性別']);
    expect(s.splitMode).toBe('compare');
    expect(s.weight).toBeNull();
    const blocks = s.blocks.filter((b): b is AnalysisBlock => b.kind === 'analysis');
    expect(blocks.map((b) => b.defId)).toEqual(['descriptives']);
    expect(blocks[0].options.slots.vars).toEqual(['總分', 'q1r']);
    expect(s.blocks.some((b) => b.kind === 'text' && b.text === '期末報告')).toBe(true);
    expect(s.activeBlock).toBeNull();
  });
  it('IF 對既有變數：條件不成立時保留原值；可以復原', async () => {
    const s = store();
    const id = s.varByName('期末考')!.id;
    const before = s.ds.cols[id].slice();
    expect((await runSyntax('IF (期末考 LT 60) 期末考 = 60.', s)).some((m) => m.kind === 'error')).toBe(false);
    const after = s.ds.cols[id];
    // 999 是使用者定義的遺漏值：條件無法判斷，保留原值
    before.forEach((x, i) => expect(after[i]).toBe(x === null || x === 999 ? x : (x as number) < 60 ? 60 : x));
    expect(before.some((x) => x !== null && (x as number) < 60)).toBe(true);
    s.undo();
    expect(s.ds.cols[id]).toEqual(before);
  });
  it('SELECT IF 設成篩選，連續的 SELECT IF 會累加', async () => {
    const s = store();
    await runSyntax('SELECT IF (性別 = 1).\nFREQUENCIES VARIABLES=年級.\nSPLIT FILE OFF.', s);
    expect(s.filter).toEqual({ expr: '(性別 = 1)', enabled: true });
    const n1 = s.selectedCount;
    expect(n1).toBeLessThan(s.ds.nrow);
    // 設定與語法結束時相同：結果跟隨全域設定，不固定
    expect((s.blocks[0] as AnalysisBlock).scope).toBeUndefined();
    await runSyntax('SELECT IF (年級 >= 3).', s);
    expect(s.filter.expr).toBe('((性別 = 1)) AND ((年級 >= 3))');
    expect(s.selectedCount).toBeLessThan(n1);
  });
  it('分析缺少必要變數時不留下空的結果區塊', async () => {
    const s = store();
    const log = await runSyntax('REGRESSION /DEPENDENT 期末考 /METHOD=STEPWISE 期末考 期中考.', s);
    expect(log[0].kind).toBe('error');
    expect(s.blocks.length).toBe(0);
  });
});

describe('分割模式與專案檔', () => {
  it('比較群組的設定可復原，並存進專案檔', () => {
    const s = store();
    const g = s.varByName('性別')!;
    expect(s.setSplit([g.id], 'compare')).toBeNull();
    expect(s.splitMode).toBe('compare');
    const p = parseProject(serializeProject({ ds: s.ds, filter: s.filter, blocks: s.blocks, settings: s.settings, split: s.split, splitMode: s.splitMode, weight: s.weight }, 'test'));
    expect(p.splitMode).toBe('compare');
    const s2 = new Store();
    s2.loadProject(p, 'x');
    expect(s2.splitMode).toBe('compare');
    s.setSplit([]);
    expect(s.splitMode).toBe('separate');
    s.undo();
    expect([s.splitNames, s.splitMode]).toEqual([['性別'], 'compare']);
    const old = JSON.parse(serializeProject({ ds: s.ds, filter: s.filter, blocks: [], settings: s.settings, split: s.split }, 'test'));
    delete old.splitMode;
    expect(parseProject(JSON.stringify(old)).splitMode).toBe('separate');
  });
  it('合併後的表格：換組時重新顯示被合併隱藏的文字', () => {
    const t: RTable = {
      type: 'table', name: 'x', title: 'T', notes: [],
      columns: [
        { name: 'pu_split1', title: '性別', superTitle: null, type: 'text', format: '', combineBelow: true },
        { name: 'var', title: '', superTitle: null, type: 'text', format: '', combineBelow: true },
        { name: 'm', title: 'Mean', superTitle: null, type: 'number', format: '', combineBelow: false },
      ],
      rows: [
        [{ v: '男' }, { v: '期末考' }, { v: 1 }],
        [{ v: '女', f: 1 }, { v: '期末考' }, { v: 2 }],
      ],
    };
    const d = toDisplay(t, DEFAULT_FORMAT, {});
    expect(d.body.map((r) => r.slice(0, 2).map((c) => c.text))).toEqual([['男', '期末考'], ['女', '期末考']]);
    expect(d.groupStart).toEqual([false, true]);
  });
});

describe('統計引擎重試', () => {
  const fake = (fail: boolean): ComputeEngine => ({
    init: async () => {
      if (fail) throw new TypeError('Failed to fetch');
      return { r: 'R', jmv: '1', jmvcore: '1', ggplot2: '1' } as EngineInfo;
    },
    sync: async () => undefined,
    setLang: async () => undefined,
    run: async () => ({ ok: true, n: 1, items: [], warnings: [] }),
    chart: async () => ({ ok: true, n: 1, items: [], warnings: [] }),
    readSav: async () => ({ n: 0, vars: [] }),
    writeSav: async () => new Uint8Array(),
    dataOp: async () => ({ ok: true, n: 0, vars: [] }),
  });
  it('啟動失敗後可以重試，成功後自動計算等待中的分析', async () => {
    const s = store();
    let calls = 0;
    await s.attachEngine(() => fake(calls++ === 0));
    expect(s.engineStatus.state).toBe('error');
    expect(s.engineStatus.error).toContain('重試');
    expect(s.canRetryEngine).toBe(true);
    const id = s.addAnalysisWith('frequencies', { vars: ['性別'] }, {});
    await new Promise((r) => setTimeout(r, 0));
    expect((s.block(id) as AnalysisBlock).result).toBeUndefined();
    s.retryEngine();
    await new Promise((r) => setTimeout(r, 20));
    expect(s.engineStatus.state).toBe('ready');
    expect(s.canRetryEngine).toBe(false);
    expect((s.block(id) as AnalysisBlock).result?.ok).toBe(true);
    expect(calls).toBe(2);
  });
});

describe('R 語法', () => {
  it('jmv 沒有的分析都有可讀的 R 語法', () => {
    const s = store();
    const cases: [string, Record<string, string[]>][] = [
      ['stepReg', { dep: ['期末考'], covs: ['期中考', '前測'] }],
      ['discrim', { group: ['地區'], vars: ['期中考', '期末考'] }],
      ['mixed', { dep: ['期末考'], cluster: ['地區'], covs: ['期中考'] }],
      ['survKM', { time: ['讀書時數'], status: ['及格'], group: ['性別'] }],
      ['survCox', { time: ['讀書時數'], status: ['及格'], covs: ['期中考'] }],
    ];
    for (const [id, slots] of cases) {
      const b = s.block(s.addAnalysisWith(id, slots, {})) as AnalysisBlock;
      const code = rSyntax(ANALYSIS_BY_ID[id], b.options);
      expect(code, id).toBeTruthy();
      expect(code, id).not.toContain('jmv::');
    }
    const b = s.block(s.addAnalysisWith('anovaOneW', { deps: ['期末考'], group: ['年級'] }, { phExtra: ['lsd', 'scheffe'] })) as AnalysisBlock;
    const code = rSyntax(ANALYSIS_BY_ID.anovaOneW, b.options)!;
    expect(code).toContain('jmv::anovaOneW');
    expect(code).not.toContain('phExtra');
    expect(code).toContain('pairwise.t.test');
    expect(code).toContain('adjust = "scheffe"');
  });
});
