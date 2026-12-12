// SPSS 語法的結構（DO IF、LOOP、DO REPEAT、巨集）、逐段生效的設定（含 TEMPORARY）、
// 新增的指令與子指令，以及「貼上語法」產生的語法能被本系統讀回。
import { describe, expect, it } from 'vitest';
import { ANALYSES, ANALYSIS_BY_ID, build, defaultOptions } from '../src/analyses/defs';
import type { AnalysisOptions } from '../src/analyses/types';
import { sampleDataset } from '../src/data/sample';
import { Store, type AnalysisBlock } from '../src/data/store';
import { parseProject, projectNotices, serializeProject } from '../src/data/io';
import { complete, highlight } from '../src/syntax/editor';
import { expandSyntax } from '../src/syntax/expand';
import { PASTEABLE, spssSyntax } from '../src/syntax/paste';
import { runSyntax } from '../src/syntax/run';
import { parseSyntax, type Action, type VarInfo } from '../src/syntax/spss';

const store = () => {
  const s = new Store();
  s.replaceDataset(sampleDataset(), 't');
  return s;
};
const info = (s: Store): VarInfo[] => s.ds.vars.map((v) => ({ name: v.name, numeric: v.type === 'numeric', nominal: v.measure === 'nominal' }));
const VARS = info(store());
const one = (src: string) => {
  const cmds = parseSyntax(src, VARS);
  if (cmds.some((c) => c.error)) throw new Error(cmds.find((c) => c.error)!.error);
  expect(cmds.length).toBe(1);
  return cmds[0];
};
const an = (a: Action) => {
  if (a.t !== 'analysis') throw new Error('not an analysis: ' + a.t);
  return a;
};
const col = (s: Store, name: string) => s.ds.cols[s.varByName(name)!.id];
const errors = (log: { kind: string; text: string }[]) => log.filter((m) => m.kind === 'error').map((m) => m.text);

describe('DO IF／ELSE IF／ELSE', () => {
  it('每個觀察值只進入第一個成立的分支；條件含遺漏值時整個結構跳過', async () => {
    const s = store();
    const log = await runSyntax(['DO IF (期末考 >= 80).', '  COMPUTE 等第 = 3.', '  COMPUTE 加分 = 期末考 + 1.', 'ELSE IF (期末考 >= 60).', '  COMPUTE 等第 = 2.', 'ELSE.', '  COMPUTE 等第 = 1.', 'END IF.'].join('\n'), s);
    expect(errors(log)).toEqual([]);
    const fin = col(s, '期末考'), g = col(s, '等第'), plus = col(s, '加分');
    fin.forEach((x, i) => {
      const missing = x === null || x === 999;
      expect(g[i]).toBe(missing ? null : (x as number) >= 80 ? 3 : (x as number) >= 60 ? 2 : 1);
      expect(plus[i]).toBe(!missing && (x as number) >= 80 ? (x as number) + 1 : null);
    });
    expect(fin.some((x) => x === 999)).toBe(true);
    // 整個結構是一個復原步驟
    s.undo();
    expect(s.varByName('等第')).toBeUndefined();
    expect(s.varByName('加分')).toBeUndefined();
  });
  it('分支裡修改條件用到的變數，不影響其他分支的判斷', async () => {
    const s = store();
    const before = col(s, '年級').slice();
    await runSyntax('DO IF (年級 = 1).\nCOMPUTE 年級 = 2.\nELSE IF (年級 = 2).\nCOMPUTE 年級 = 1.\nEND IF.', s);
    col(s, '年級').forEach((x, i) => expect(x).toBe(before[i] === 1 ? 2 : before[i] === 2 ? 1 : before[i]));
  });
  it('缺少 END IF、放了不支援的指令時回報錯誤，且不執行', async () => {
    const s = store();
    expect(errors(await runSyntax('DO IF (年級 = 1).\nCOMPUTE x = 1.', s))[0]).toContain('END IF');
    expect(errors(await runSyntax('DO IF (年級 = 1).\nFREQUENCIES VARIABLES=性別.\nEND IF.', s))[0]).toContain('只支援');
    expect(errors(await runSyntax('END IF.', s))[0]).toContain('DO IF');
    expect(s.varByName('x')).toBeUndefined();
    expect(s.blocks.length).toBe(0);
  });
});

describe('LOOP', () => {
  it('固定次數的迴圈與迴圈變數', async () => {
    const s = store();
    const log = await runSyntax('COMPUTE 階乘 = 1.\nLOOP #i = 1 TO 5.\nCOMPUTE 階乘 = 階乘 * #i.\nEND LOOP.', s);
    expect(errors(log)).toEqual([]);
    expect(col(s, '階乘').every((x) => x === 120)).toBe(true);
  });
  it('上限可以是每個觀察值不同的算式；BY 與 END LOOP IF', async () => {
    const s = store();
    await runSyntax('COMPUTE 累加 = 0.\nLOOP #k = 1 TO 年級.\nCOMPUTE 累加 = 累加 + #k.\nEND LOOP.', s);
    col(s, '年級').forEach((g, i) => expect(col(s, '累加')[i]).toBe(((g as number) * ((g as number) + 1)) / 2));
    await runSyntax('COMPUTE n = 0.\nLOOP #j = 10 TO 1 BY -3.\nCOMPUTE n = n + 1.\nEND LOOP.', s);
    expect(col(s, 'n')[0]).toBe(4);
    // 倍增到超過 100 為止：1, 2, 4, …, 128
    await runSyntax('COMPUTE v = 1.\nLOOP.\nCOMPUTE v = v * 2.\nEND LOOP IF (v > 100).', s);
    expect(col(s, 'v')[0]).toBe(128);
  });
  it('LOOP IF 與 BREAK 只讓符合條件的觀察值離開迴圈', async () => {
    const s = store();
    await runSyntax('COMPUTE c = 0.\nLOOP #i = 1 TO 10.\nDO IF (#i > 年級).\nBREAK.\nEND IF.\nCOMPUTE c = c + 1.\nEND LOOP.', s);
    col(s, '年級').forEach((g, i) => expect(col(s, 'c')[i]).toBe(g));
    await runSyntax('COMPUTE w = 0.\nLOOP IF (w < 年級).\nCOMPUTE w = w + 1.\nEND LOOP.', s);
    col(s, '年級').forEach((g, i) => expect(col(s, 'w')[i]).toBe(g));
  });
  it('沒有結束條件的迴圈最多執行 40 次', async () => {
    const s = store();
    const log = await runSyntax('COMPUTE z = 0.\nLOOP.\nCOMPUTE z = z + 1.\nEND LOOP.', s);
    expect(col(s, 'z')[0]).toBe(40);
    expect(log.some((m) => m.kind === 'note' && m.text.includes('40'))).toBe(true);
  });
});

describe('DO REPEAT 與巨集', () => {
  it('DO REPEAT：代號依序換成清單裡的值', async () => {
    const cmds = expandSyntax('DO REPEAT x = q1 TO q3 / y = r1 TO r3 / k = 1 TO 3.\nCOMPUTE y = 6 - x + k.\nEND REPEAT.', VARS.map((v) => v.name));
    expect(cmds.map((c) => c.text)).toEqual(['COMPUTE r1 = 6 - q1 + 1', 'COMPUTE r2 = 6 - q2 + 2', 'COMPUTE r3 = 6 - q3 + 3']);
    const s = store();
    expect(errors(await runSyntax('DO REPEAT x = q1 q2 / y = 反1 反2.\nCOMPUTE y = 6 - x.\nEND REPEAT.', s))).toEqual([]);
    col(s, 'q2').forEach((v, i) => expect(col(s, '反2')[i]).toBe(6 - (v as number)));
    expect(expandSyntax('DO REPEAT x = a b / y = c.\nCOMPUTE y = x.\nEND REPEAT.')[0].error).toContain('長度');
  });
  it('巨集：位置引數、關鍵字引數、預設值', () => {
    const src = ['DEFINE !desc (!POS !TOKENS(1) / vars = !CMDEND)', 'DESCRIPTIVES VARIABLES=!vars /STATISTICS=!1.', '!ENDDEFINE.', '!desc MEAN vars = 期中考 期末考.'].join('\n');
    expect(expandSyntax(src).map((c) => c.text)).toEqual(['DESCRIPTIVES VARIABLES=期中考 期末考 /STATISTICS=MEAN']);
    const a = an(parseSyntax(src, VARS)[0].actions[0]);
    expect(a).toMatchObject({ defId: 'descriptives', slots: { vars: ['期中考', '期末考'] }, opts: { mean: true, sd: false } });
    const d = expandSyntax("DEFINE !t (grp = !DEFAULT(性別) !TOKENS(1) / dv = !CHAREND('/') / lst = !ENCLOSE('(', ')'))\nONEWAY !dv BY !grp.\nFREQUENCIES VARIABLES=!lst.\n!ENDDEFINE.\n!t dv = 期中考 期末考 / lst = (q1 q2).");
    expect(d.map((c) => c.text)).toEqual(['ONEWAY 期中考 期末考 BY 性別', 'FREQUENCIES VARIABLES=q1 q2']);
  });
  it('巨集：!DO、!IF、!CONCAT、!LET，以及沒有引數的巨集當作變數清單', () => {
    const src = ['DEFINE !items () q1 q2 q3 !ENDDEFINE.', 'DEFINE !rev (n = !TOKENS(1))', '!DO !i = 1 !TO !n', 'COMPUTE !CONCAT(r, !i) = 6 - !CONCAT(q, !i).', '!DOEND', '!IF (!n !EQ 2) !THEN', 'FREQUENCIES VARIABLES=r1 r2.', '!IFEND', '!ENDDEFINE.', '!rev n = 2.', 'RELIABILITY /VARIABLES=!items.'].join('\n');
    const out = expandSyntax(src).map((c) => c.text.replace(/\s+/g, ' ').trim());
    expect(out).toEqual(['COMPUTE r1 = 6 - q1', 'COMPUTE r2 = 6 - q2', 'FREQUENCIES VARIABLES=r1 r2', 'RELIABILITY /VARIABLES=q1 q2 q3']);
    const lst = expandSyntax('DEFINE !f (!POS !CMDEND)\n!DO !v !IN (!1)\nFREQUENCIES VARIABLES=!v.\n!DOEND\n!ENDDEFINE.\n!f 性別 年級.').map((c) => c.text.trim());
    expect(lst).toEqual(['FREQUENCIES VARIABLES=性別', 'FREQUENCIES VARIABLES=年級']);
    expect(expandSyntax('DEFINE !bad (x = !TOKENS(1))\nFREQUENCIES VARIABLES=!x.')[0].error).toContain('!ENDDEFINE');
  });
  it('巨集展開後的指令可以執行，錯誤訊息指向呼叫的那一行', async () => {
    const s = store();
    const log = await runSyntax('DEFINE !f (v = !CMDEND)\nFREQUENCIES VARIABLES=!v.\n!ENDDEFINE.\n\n!f v = 性別.\n!f v = 不存在.', s);
    expect(s.blocks.length).toBe(1);
    expect(log.filter((m) => m.kind === 'error').map((m) => m.line)).toEqual([6]);
  });
});

describe('逐段生效的分割、加權與篩選', () => {
  it('每個分析採用執行到它那一行時的設定；與最後設定相同的結果不固定', async () => {
    const s = store();
    const log = await runSyntax(['SPLIT FILE LAYERED BY 性別.', 'FREQUENCIES VARIABLES=年級.', 'SPLIT FILE OFF.', 'WEIGHT BY 年級.', 'FREQUENCIES VARIABLES=地區.', 'WEIGHT OFF.', 'FREQUENCIES VARIABLES=及格.'].join('\n'), s);
    expect(errors(log)).toEqual([]);
    const b = s.blocks.filter((x): x is AnalysisBlock => x.kind === 'analysis');
    expect(b[0].scope).toEqual({ split: [s.varByName('性別')!.id], splitMode: 'compare', weight: null, filter: null });
    expect(b[1].scope).toEqual({ split: [], splitMode: 'separate', weight: s.varByName('年級')!.id, filter: null });
    expect(b[2].scope).toBeUndefined();
    expect([s.split, s.weight]).toEqual([[], null]);
    expect(log.filter((m) => m.kind === 'note' && m.text.includes('固定採用')).map((m) => m.line)).toEqual([2, 5]);
    expect(s.describeScope(b[0].scope!)).toBe('分割 性別（比較群組）；不加權；不篩選');
    s.setBlockScope(b[0].id, null);
    expect((s.block(b[0].id) as AnalysisBlock).scope).toBeUndefined();
  });
  it('TEMPORARY：SELECT IF 只用於下一個分析，不改變全域的篩選', async () => {
    const s = store();
    const log = await runSyntax(['TEMPORARY.', 'SELECT IF (性別 = 1).', 'FREQUENCIES VARIABLES=年級.', 'FREQUENCIES VARIABLES=地區.'].join('\n'), s);
    expect(errors(log)).toEqual([]);
    const b = s.blocks.filter((x): x is AnalysisBlock => x.kind === 'analysis');
    expect(b[0].scope?.filter).toBe('(性別 = 1)');
    expect(b[1].scope).toBeUndefined();
    expect(s.filter.enabled).toBe(false);
    expect(errors(await runSyntax('TEMPORARY.\nCOMPUTE x = 1.\nFREQUENCIES VARIABLES=年級.', s))[0]).toContain('TEMPORARY');
  });
});

describe('新增的指令與子指令', () => {
  it('ONEWAY 的 SNK、DUNCAN、DUNNETT', () => {
    expect(an(one('ONEWAY 期末考 BY 年級 /POSTHOC=SNK DUNCAN DUNNETT(1) ALPHA(0.05).').actions[0]).opts).toMatchObject({ phExtra: ['snk', 'duncan', 'dunnett'], dunnettRef: 'first' });
    expect(an(one('ONEWAY 期末考 BY 年級 /POSTHOC=DUNNETT.').actions[0]).opts.dunnettRef).toBe('last');
  });
  it('REGRESSION：ENTER 區塊之後接逐步區塊', () => {
    const a = an(one('REGRESSION /DEPENDENT 期末考 /METHOD=ENTER q1 /METHOD=STEPWISE 期中考 性別 前測.').actions[0]);
    expect(a).toMatchObject({ defId: 'stepReg', slots: { forced: ['q1'], covs: ['期中考', '前測'], factors: ['性別'] }, opts: { method: 'stepwise' } });
  });
  it('DISCRIMINANT、CLUSTER、KM、COXREG、MIXED 的新選項', () => {
    expect(an(one('DISCRIMINANT /GROUPS=年級(1 4) /VARIABLES=期中考 期末考 /METHOD=WILKS /FIN=3 /FOUT=2 /STATISTICS=BOXM COEFF CROSSVALID TABLE.').actions[0]).opts).toMatchObject({ method: 'stepwise', fin: 3, fout: 2, boxM: true, fisher: true, loo: true, classify: true });
    expect(an(one('CLUSTER 前測 後測 /METHOD WAVERAGE /MEASURE=COSINE /PRINT SCHEDULE CLUSTER(4).').actions[0]).opts).toMatchObject({ method: 'within', measure: 'cosine', membership: true, k: 4 });
    expect(an(one('CLUSTER 前測 後測 /MEASURE=MINKOWSKI(4).').actions[0]).opts).toMatchObject({ measure: 'minkowski', power: 4 });
    expect(an(one('KM 讀書時數 BY 地區 /STATUS=及格(1) /STRATA=性別 /TEST LOGRANK /COMPARE OVERALL PAIRWISE.').actions[0])).toMatchObject({ slots: { strata: ['性別'] }, opts: { pairwise: true } });
    const cox = an(one('COXREG 讀書時數 /STATUS=及格(1) /STRATA=地區 /CATEGORICAL=年級 /CONTRAST (年級)=Indicator(1) /METHOD=FSTEP(LR) 期中考 年級 /CRITERIA=PIN(.1) POUT(.2).').actions[0]);
    expect(cox).toMatchObject({ slots: { covs: ['期中考'], factors: ['年級'], strata: ['地區'] }, opts: { method: 'forward', ref: 'first', pin: 0.1, pout: 0.2 } });
    expect(an(one('COXREG 讀書時數 /STATUS=及格(1) /METHOD=ENTER 期中考.').actions[0]).opts).toMatchObject({ method: 'enter', ref: 'last' });
    const rep = an(one('MIXED 後測 BY 年級 性別 /FIXED=年級 性別 年級*性別 | SSTYPE(3) /REPEATED=年級 | SUBJECT(地區) COVTYPE(AR1).').actions[0]);
    expect(rep).toMatchObject({ slots: { cluster: ['地區'], repeated: ['年級'], factors: ['年級', '性別'] }, opts: { covtype: 'ar1', inter: 'factors' } });
    const two = an(one('MIXED 期末考 WITH 期中考 /RANDOM=INTERCEPT | SUBJECT(地區) /RANDOM=INTERCEPT | SUBJECT(年級).').actions[0]);
    expect(two.slots).toMatchObject({ cluster: ['地區'], cluster2: ['年級'] });
  });
  it('CROSSTABS 的 McNemar', () => {
    expect(an(one('CROSSTABS /TABLES=及格 BY 性別 /STATISTICS=MCNEMAR.').actions[0])).toMatchObject({ defId: 'contTablesPaired', opts: { exact: true } });
  });
  it('AGGREGATE、VARSTOCASES、CASESTOVARS、FLIP', () => {
    expect(one('AGGREGATE /OUTFILE=* MODE=ADDVARIABLES /BREAK=地區 性別 /平均 = MEAN(期末考) /高 低 = MAX(期中考 期末考) /人數 = N.').actions[0]).toEqual({
      t: 'aggregate', by: ['地區', '性別'], mode: 'add', count: '人數',
      aggs: [{ src: '期末考', fn: 'mean', name: '平均' }, { src: '期中考', fn: 'max', name: '高' }, { src: '期末考', fn: 'max', name: '低' }],
    });
    expect(one('AGGREGATE /OUTFILE=* /BREAK=地區 /m = SD(期末考).').actions[0]).toMatchObject({ mode: 'replace', count: null });
    expect(one('VARSTOCASES /MAKE 分數 FROM 前測 後測 追蹤 /MAKE 題 FROM q1 q2 q3 /INDEX=時間 /KEEP=性別 /NULL=KEEP.').actions[0]).toEqual({
      t: 'tolong', stacks: [{ name: '分數', vars: ['前測', '後測', '追蹤'] }, { name: '題', vars: ['q1', 'q2', 'q3'] }], indexName: '時間', keep: ['性別'], dropMissing: false,
    });
    expect(one('CASESTOVARS /ID=性別 /INDEX=年級 /DROP=q1.').actions[0]).toEqual({ t: 'towide', id: ['性別'], index: '年級', drop: ['q1'] });
    expect(one('FLIP VARIABLES=前測 後測 /NEWNAMES=地區.').actions[0]).toEqual({ t: 'transpose', vars: ['前測', '後測'], names: '地區' });
  });
});

describe('貼上語法', () => {
  const s = store();
  const ctx = { values: (n: string) => { const v = s.varByName(n); return v ? s.ds.cols[v.id].filter((x) => x !== null) : []; } };
  const SLOTS: Record<string, AnalysisOptions['slots']> = {
    frequencies: { vars: ['性別', '年級'] }, descriptives: { vars: ['期中考', '期末考'], splitBy: [] }, ttestOneS: { vars: ['期中考'] }, ttestIS: { vars: ['期末考'], group: ['性別'] },
    ttestPS: { pairs: [{ i1: '前測', i2: '後測' }] }, anovaOneW: { deps: ['期末考'], group: ['年級'] }, anova: { dep: ['期末考'], factors: ['性別', '年級'], covs: ['期中考'] },
    corrMatrix: { vars: ['期中考', '期末考'] }, contTables: { rows: ['性別'], cols: ['及格'], layers: [] }, contTablesPaired: { rows: ['性別'], cols: ['及格'] },
    linReg: { dep: ['期末考'], covs: ['期中考'], factors: [], covs2: ['讀書時數'], factors2: [] }, stepReg: { dep: ['期末考'], forced: ['q1'], covs: ['期中考', '前測'], factors: [] },
    logRegBin: { dep: ['及格'], covs: ['期中考'], factors: ['性別'], covs2: [], factors2: [] }, reliability: { vars: ['q1', 'q2', 'q3'], revItems: [] }, pca: { vars: ['q1', 'q2', 'q3'] }, efa: { vars: ['q1', 'q2', 'q3'] },
    clusterKM: { vars: ['前測', '後測'] }, clusterH: { vars: ['前測', '後測'] }, discrim: { group: ['年級'], vars: ['期中考', '期末考'] }, propTestN: { var: ['性別'] },
    anovaNP: { deps: ['期末考'], group: ['年級'] }, anovaRMNP: { measures: ['前測', '後測', '追蹤'] }, survKM: { time: ['讀書時數'], status: ['及格'], group: ['性別'], strata: [] },
    survCox: { time: ['讀書時數'], status: ['及格'], covs: ['期中考'], factors: ['性別'], strata: [], tvars: [] }, mixed: { dep: ['期末考'], cluster: ['地區'], covs: ['期中考'], factors: ['性別'], slopes: [], cluster2: [], repeated: [] },
    chartHist: { x: ['期末考'], group: [] }, chartBar: { x: ['地區'], y: ['期末考'], group: ['性別'] }, chartLine: { x: ['年級'], y: ['期末考'], group: [] }, chartPie: { x: ['地區'] },
    chartScatter: { x: ['期中考'], y: ['期末考'], group: ['性別'] }, chartScatMat: { vars: ['期中考', '期末考', '前測'] }, chartScatter3D: { x: ['期中考'], y: ['讀書時數'], z: ['期末考'], group: ['性別'] }, chartMeans: { y: ['期末考'], group: ['年級'] },
  };
  it('每一種可貼上的分析都有測試用的變數', () => {
    expect(Object.keys(SLOTS).sort()).toEqual([...PASTEABLE].sort());
    for (const id of PASTEABLE) expect(ANALYSIS_BY_ID[id], id).toBeTruthy();
    expect(ANALYSES.length).toBeGreaterThan(PASTEABLE.size);
  });
  for (const id of Object.keys(SLOTS)) {
    it(`${id}：產生的語法能被讀回成相同的分析與變數`, () => {
      const def = ANALYSIS_BY_ID[id];
      const o = defaultOptions(def);
      Object.assign(o.slots, SLOTS[id]);
      expect(build(def, o).kind).not.toBe('incomplete');
      const r = spssSyntax(def, o, ctx);
      expect(r.syntax, r.notes.join()).toBeTruthy();
      const cmds = parseSyntax(r.syntax!, VARS);
      expect(cmds.map((c) => c.error).filter(Boolean), r.syntax!).toEqual([]);
      const a = an(cmds[0].actions[0]);
      expect(a.defId, r.syntax!).toBe(id);
      for (const k of Object.keys(SLOTS[id])) expect(a.slots[k] ?? [], `${id}.${k}: ${r.syntax}`).toEqual(SLOTS[id][k]);
    });
  }
  it('選項也會寫進語法並讀回', () => {
    const rt = (id: string, opts: AnalysisOptions['opts'], slots = SLOTS[id]) => {
      const def = ANALYSIS_BY_ID[id];
      const o = defaultOptions(def);
      Object.assign(o.slots, slots);
      Object.assign(o.opts, opts);
      const r = spssSyntax(def, o, ctx);
      return { text: r.syntax!, notes: r.notes, back: an(parseSyntax(r.syntax!, VARS)[0].actions[0]) };
    };
    expect(rt('anovaOneW', { phMethod: 'tukey', phExtra: ['scheffe', 'snk', 'dunnett'], dunnettRef: 'first' }).back.opts).toMatchObject({ phMethod: 'tukey', phExtra: ['scheffe', 'snk', 'dunnett'], dunnettRef: 'first' });
    expect(rt('stepReg', { method: 'backward', pin: 0.01, pout: 0.02 }).back.opts).toMatchObject({ method: 'backward', pin: 0.01, pout: 0.02 });
    expect(rt('discrim', { method: 'stepwise', boxM: true, loo: true, prior: 'size' }).back.opts).toMatchObject({ method: 'stepwise', boxM: true, loo: true, prior: 'size' });
    expect(rt('survCox', { method: 'backward', ref: 'first' }).back.opts).toMatchObject({ method: 'backward', ref: 'first' });
    expect(rt('clusterH', { method: 'within', measure: 'pearson', k: 4, membership: true }).back.opts).toMatchObject({ method: 'within', measure: 'pearson', k: 4, membership: true });
    expect(rt('mixed', { inter: 'all2', covtype: 'ar1' }, { ...SLOTS.mixed, repeated: ['年級'] }).back).toMatchObject({ slots: { repeated: ['年級'] }, opts: { inter: 'all2', covtype: 'ar1' } });
    expect(rt('ttestIS', {}).text).toContain('GROUPS=性別(1 2)');
    expect(rt('discrim', {}).text).toContain('/GROUPS=年級(1 4)');
    expect(rt('linReg', {}, { ...SLOTS.linReg, factors: ['性別'] }).notes[0]).toContain('虛擬變數');
  });
  it('設定不完整、或沒有對應語法的分析，回報原因而不產生語法', () => {
    expect(spssSyntax(ANALYSIS_BY_ID.frequencies, defaultOptions(ANALYSIS_BY_ID.frequencies), ctx)).toMatchObject({ syntax: null });
    expect(spssSyntax(ANALYSIS_BY_ID.cfa, defaultOptions(ANALYSIS_BY_ID.cfa), ctx).syntax).toBeNull();
  });
  it('貼上的語法送到語法視窗', () => {
    const st = store();
    st.pasteSyntax('FREQUENCIES VARIABLES=性別.');
    st.pasteSyntax('EXECUTE.');
    expect(st.takePendingSyntax()).toBe('FREQUENCIES VARIABLES=性別.\nEXECUTE.');
    expect(st.takePendingSyntax()).toBeNull();
  });
});

describe('語法視窗的編輯輔助', () => {
  it('上色的片段接起來等於原文；指令、子指令、註解、字串、數字各有類別', () => {
    const src = "* 註解 FREQUENCIES.\nFREQUENCIES VARIABLES=性別 /BARCHART.\n\nRECODE q1 (1=5) ('a'=2) INTO r1.\n!m x = 3.\nDO IF (x >= 1.5).\n  COMPUTE y = 2.\nEND IF.";
    const t = highlight(src);
    expect(t.map((x) => x.text).join('')).toBe(src);
    const of = (kind: string) => t.filter((x) => x.kind === kind).map((x) => x.text);
    expect(of('comment')).toEqual(['* 註解 FREQUENCIES.']);
    expect(of('command')).toEqual(['FREQUENCIES', 'RECODE', 'DO IF', 'COMPUTE', 'END IF']);
    expect(of('sub')).toEqual(['/BARCHART']);
    expect(of('string')).toEqual(["'a'"]);
    expect(of('macro')).toEqual(['!m']);
    expect(of('number')).toEqual(['1', '5', '2', '3', '1.5', '2']);
    expect(highlight('').length).toBe(0);
    // 變數名稱裡的數字（q1、r1）不算數字
    expect(of('plain').join('')).toContain('q1');
  });
  it('自動完成：指令開頭提示指令，其餘提示變數與關鍵字', () => {
    const names = VARS.map((v) => v.name);
    expect(complete('FRE', 3, names)?.items[0]).toEqual({ text: 'FREQUENCIES', kind: 'command' });
    const at = (t: string) => complete(t, t.length, names);
    expect(at('FREQUENCIES VARIABLES=期')?.items.map((i) => i.text)).toEqual(['期中考', '期末考']);
    expect(at('FREQUENCIES VARIABLES=性別.\nDES')?.items[0].text).toBe('DESCRIPTIVES');
    expect(complete('T-TEST GR', 9, names)?.items.map((i) => i.text)).toContain('GROUPS');
    expect(complete('FREQUENCIES ', 12, names)).toBeNull();
    // 游標在字的中間時不提示
    expect(complete('FREQ', 2, names)).toBeNull();
  });
});

describe('專案檔版本', () => {
  it('結果專用的設定存進專案檔；舊版的 Cox 迴歸保留第一組為參照，並提示會改變的分析', async () => {
    const s = store();
    await runSyntax('SPLIT FILE BY 性別.\nFREQUENCIES VARIABLES=年級.\nSPLIT FILE OFF.', s);
    s.addAnalysisWith('survCox', { time: ['讀書時數'], status: ['及格'], factors: ['性別'] }, {});
    s.addAnalysisWith('mixed', { dep: ['期末考'], cluster: ['地區'] }, {});
    const text = serializeProject({ ds: s.ds, filter: s.filter, blocks: s.blocks, settings: s.settings, split: s.split, splitMode: s.splitMode, weight: s.weight }, 'test');
    const p = parseProject(text);
    expect((p.blocks[0] as AnalysisBlock).scope?.split).toEqual([s.varByName('性別')!.id]);
    expect((p.blocks[1] as AnalysisBlock).options.opts.ref).toBe('last');
    expect(projectNotices(text)).toEqual([]);
    // 模擬格式版本 1 的檔案：沒有 ref 選項
    const old = JSON.parse(text);
    old.version = 1;
    delete old.blocks[1].options.opts.ref;
    const p1 = parseProject(JSON.stringify(old));
    expect((p1.blocks[1] as AnalysisBlock).options.opts.ref).toBe('first');
    const notes = projectNotices(JSON.stringify(old));
    expect(notes.length).toBe(2);
    expect(notes[0]).toContain('線性混合模型');
    expect(notes[1]).toContain('Cox');
    old.version = 99;
    expect(() => parseProject(JSON.stringify(old))).toThrow(/較新版/);
  });
});
