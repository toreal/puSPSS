// 把解析後的 SPSS 語法套用到 Store。
import { ANALYSIS_BY_ID, build } from '../analyses/defs';
import type { BlockScope, Store } from '../data/store';
import { parseSyntax, type Action, type VarInfo } from './spss';
import { tx } from '../i18n';

export interface SyntaxMessage {
  line: number;
  head: string;
  kind: 'ok' | 'error' | 'note';
  text: string;
}

const varInfo = (store: Store): VarInfo[] => store.ds.vars.map((v) => ({ name: v.name, numeric: v.type === 'numeric', nominal: v.measure === 'nominal' }));

const WORD = '[\\p{L}\\p{N}_#$@.]';
/** 把算式裡的迴圈變數換成目前的數值 */
type Sub = (expr: string) => string;
const withIndex = (prev: Sub, name: string, value: number): Sub => {
  const re = new RegExp(`(?<!${WORD})${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!${WORD})`, 'giu');
  return (expr) => prev(expr).replace(re, () => (value < 0 ? `(${value})` : String(value)));
};

/**
 * 執行 DO IF、LOOP 裡的轉換。mask：目前仍在執行這段程式的觀察值（null 表示全部）。
 * 與 SPSS 逐筆執行的結果相同：條件在進入結構時先算好，各分支只作用在自己的觀察值上。
 */
function transform(store: Store, actions: Action[], mask: boolean[] | null, sub: Sub, loopActive: boolean[] | null): string | null {
  const n = store.ds.nrow;
  const on = (i: number) => (mask ? mask[i] : true);
  for (const a of actions) {
    if (a.t === 'compute') {
      let m = mask;
      if (a.cond !== undefined) {
        const cv = store.condValues(sub(a.cond));
        m = cv.map((c, i) => on(i) && c === true);
      }
      const err = store.computeWhere(a.name, sub(a.expr), m ? [...m] : null);
      if (err) return err;
    } else if (a.t === 'doif') {
      // 先算出每個分支作用的觀察值，再依序執行（條件含遺漏值的觀察值跳過整個結構）
      let remaining: boolean[] = Array.from({ length: n }, (_, i) => on(i));
      const masks: boolean[][] = [];
      for (const b of a.branches) {
        if (b.cond === null) {
          masks.push(remaining);
          remaining = remaining.map(() => false);
          continue;
        }
        const cv = store.condValues(sub(b.cond));
        masks.push(remaining.map((r, i) => r && cv[i] === true));
        remaining = remaining.map((r, i) => r && cv[i] === false);
      }
      for (let k = 0; k < a.branches.length; k++) {
        if (!masks[k].some(Boolean)) continue;
        const err = transform(store, a.branches[k].body, masks[k], sub, loopActive);
        if (err) return err;
        // 分支裡的 BREAK 已把觀察值移出迴圈：同一輪後面的指令不再作用於它們
        if (loopActive && mask) for (let i = 0; i < n; i++) if (!loopActive[i]) mask[i] = false;
      }
    } else if (a.t === 'loop') {
      const active: boolean[] = Array.from({ length: n }, (_, i) => on(i));
      const limit = a.index ? null : 40;
      let toVals: (number | null)[] | null = null;
      if (a.index) toVals = store.numValues(sub(a.index.to));
      for (let k = 0; ; k++) {
        if (limit !== null && k >= limit) break;
        if (k >= 100000) return tx('LOOP ran more than 100,000 times and was stopped');
        let s = sub;
        if (a.index) {
          const v = a.index.from + k * a.index.by;
          const up = a.index.by > 0;
          for (let i = 0; i < n; i++) {
            const t = toVals![i];
            if (active[i] && (t === null || (up ? v > t : v < t))) active[i] = false;
          }
          s = withIndex(sub, a.index.name, v);
        }
        if (a.whileCond !== undefined && active.some(Boolean)) {
          const cv = store.condValues(s(a.whileCond));
          for (let i = 0; i < n; i++) if (active[i] && cv[i] !== true) active[i] = false;
        }
        if (!active.some(Boolean)) break;
        const err = transform(store, a.body, active, s, active);
        if (err) return err;
        if (a.untilCond !== undefined) {
          const cv = store.condValues(s(a.untilCond));
          for (let i = 0; i < n; i++) if (active[i] && cv[i] === true) active[i] = false;
        }
      }
    } else if (a.t === 'break') {
      if (!loopActive) return tx('BREAK can only be used inside LOOP');
      for (let i = 0; i < n; i++) if (on(i)) loopActive[i] = false;
      if (mask) for (let i = 0; i < n; i++) mask[i] = false;
    } else return tx('Only COMPUTE, IF, DO IF, LOOP and BREAK are supported inside DO IF and LOOP');
  }
  return null;
}

interface RunState {
  /** TEMPORARY 之後、下一個程序之前的暫時設定；null 表示沒有 */
  temp: BlockScope | null;
  /** 這次執行產生的結果與它們當時的觀察值設定 */
  created: { id: string; scope: BlockScope; line: number; head: string }[];
  analyses: number;
}

const sameScope = (a: BlockScope, b: BlockScope) => JSON.stringify([a.split, a.split.length ? a.splitMode : '', a.weight, a.filter]) === JSON.stringify([b.split, b.split.length ? b.splitMode : '', b.weight, b.filter]);

async function apply(store: Store, a: Action, st: RunState, notes: string[], line: number, head: string): Promise<string | null> {
  const id = (name: string) => store.varByName(name)!.id;
  if (st.temp && !['analysis', 'split', 'weight', 'filter', 'temporary', 'text', 'noop'].includes(a.t)) {
    return tx('Between TEMPORARY and the next analysis, only SELECT IF, FILTER, SPLIT FILE and WEIGHT are supported');
  }
  switch (a.t) {
    case 'analysis': {
      const def = ANALYSIS_BY_ID[a.defId];
      const scope = st.temp ?? store.currentScope();
      const bid = store.addAnalysisWith(a.defId, a.slots, a.opts, scope);
      const b = store.block(bid);
      const built = b && b.kind === 'analysis' ? build(def, b.options) : null;
      if (built?.kind === 'incomplete') {
        store.removeBlock(bid);
        return built.message;
      }
      st.created.push({ id: bid, scope, line, head });
      st.analyses++;
      return null;
    }
    case 'temporary':
      st.temp = store.currentScope();
      return null;
    case 'split':
      if (st.temp) {
        st.temp = { ...st.temp, split: a.vars.map(id), splitMode: a.vars.length ? a.mode : 'separate' };
        return a.vars.length > 3 ? tx('At most 3 grouping variables are allowed') : null;
      }
      return store.setSplit(a.vars.map(id), a.mode);
    case 'weight':
      if (st.temp) {
        st.temp = { ...st.temp, weight: a.name === null ? null : id(a.name) };
        return null;
      }
      return store.setWeight(a.name === null ? null : id(a.name));
    case 'filter': {
      if (st.temp) {
        const cur = st.temp.filter;
        st.temp = { ...st.temp, filter: a.expr === null ? null : a.and && cur ? `(${cur}) AND (${a.expr})` : a.expr };
        try {
          if (st.temp.filter) store.condValues(st.temp.filter);
        } catch (e) {
          return (e as Error).message;
        }
        return null;
      }
      if (a.expr === null) return store.setFilter({ ...store.filter, enabled: false });
      const cur = store.filter.enabled && store.filter.expr.trim() ? store.filter.expr : null;
      return store.setFilter({ expr: a.and && cur ? `(${cur}) AND (${a.expr})` : a.expr, enabled: true });
    }
    case 'sort':
      store.sortBy(a.keys.map((k) => ({ id: id(k.name), desc: k.desc })));
      return null;
    case 'compute': {
      const old = store.varByName(a.name);
      if (old && st.analyses) notes.push(tx('The original values of “{0}” have been replaced: earlier results that use this variable are recalculated with the new values (SPSS uses the values at that point)', a.name));
      // IF 指令：條件成立的觀察值才指定新值，其餘保留原值（新變數則為遺漏值）；一次性套用
      if (a.cond !== undefined) return store.computeWhere(a.name, a.expr, a.cond);
      // 算式用到目標變數自己（例如 COMPUTE x = x + 1）：先算出數值再覆蓋，避免自我參照的規則
      if (old && !old.transform && store.exprUses(a.expr, old.name)) return store.computeWhere(a.name, a.expr, null);
      return store.setTransformVariable(old?.id ?? null, a.name, { kind: 'compute', expr: a.expr });
    }
    case 'doif':
    case 'loop':
    case 'break':
      try {
        return store.batch(() => transform(store, [a], null, (e) => e, null));
      } catch (e) {
        return (e as Error).message;
      }
    case 'recode': {
      for (let i = 0; i < a.sources.length; i++) {
        const src = store.varByName(a.sources[i])!;
        if (!a.into.length && st.analyses) notes.push(tx('“{0}” has been recoded: earlier results that use this variable are recalculated with the new values (SPSS uses the values at that point)', src.name));
        const err = a.into.length ? store.setTransformVariable(store.varByName(a.into[i])?.id ?? null, a.into[i], { kind: 'recode', source: src.id, rules: a.rules }) : store.recodeInPlace(src.id, a.rules);
        if (err) return err;
      }
      return null;
    }
    case 'aggregate': {
      if (a.mode === 'replace' && st.analyses) notes.push(tx('The data have been replaced by the aggregated result: earlier results are recalculated with the new data and show an error if a variable they use no longer exists'));
      return store.aggregate({ op: 'aggregate', by: a.by, aggs: a.aggs, count: a.count, mode: a.mode });
    }
    case 'tolong': {
      const stacked = new Set(a.stacks.flatMap((s) => s.vars));
      const keep = a.keep ?? store.ds.vars.map((v) => v.name).filter((n) => !stacked.has(n));
      return store.restructure({ op: 'tolong', keep, stacks: a.stacks, indexName: a.indexName, dropMissing: a.dropMissing });
    }
    case 'towide': {
      // 與 SPSS 相同：在每個識別值內固定不變的變數保留一份，會變動的變數依索引值展開
      const others = store.ds.vars.filter((v) => !a.id.includes(v.name) && v.name !== a.index && !a.drop.includes(v.name));
      const idCols = a.id.map((nm) => store.ds.cols[id(nm)]);
      const key = (i: number) => idCols.map((c) => String(c[i])).join('\u0001');
      const keep: string[] = [], values: string[] = [];
      for (const v of others) {
        const col = store.ds.cols[v.id];
        const first = new Map<string, unknown>();
        let varies = false;
        for (let i = 0; i < store.ds.nrow && !varies; i++) {
          const k = key(i);
          if (!first.has(k)) first.set(k, col[i]);
          else if (first.get(k) !== col[i]) varies = true;
        }
        (varies ? values : keep).push(v.name);
      }
      if (!values.length) return tx('No variable varies within the same ID value, so there is no need to restructure to wide format');
      return store.restructure({ op: 'towide', id: a.id, index: a.index, values, keep });
    }
    case 'transpose':
      return store.restructure({ op: 'transpose', vars: a.vars, names: a.names });
    case 'text':
      if (a.text.trim()) store.addText(undefined, a.text.trim());
      return null;
    case 'noop':
      return null;
  }
}

const DONE: Record<Action['t'], string> = {
  analysis: 'Added to results',
  split: 'Split file set',
  weight: 'Weighting set',
  filter: 'Filter set',
  sort: 'Sorted',
  compute: 'Variable computed',
  recode: 'Recoded',
  text: 'Text added',
  doif: 'DO IF executed',
  loop: 'LOOP executed',
  break: 'Skipped',
  temporary: 'The following settings apply only to the next analysis',
  aggregate: 'Aggregated',
  tolong: 'Restructured (variables to cases)',
  towide: 'Restructured (cases to variables)',
  transpose: 'Transposed',
  noop: 'Skipped (this app does not need this command)',
};

/** 依序執行語法；某個指令失敗時繼續執行後面的指令，並回報每個指令的結果 */
export async function runSyntax(src: string, store: Store): Promise<SyntaxMessage[]> {
  const out: SyntaxMessage[] = [];
  const st: RunState = { temp: null, created: [], analyses: 0 };
  // 每個指令都以當下的變數清單重新解析（前面的 COMPUTE 可能新增了變數）
  let offset = 0;
  for (;;) {
    const cmds = parseSyntax(src, varInfo(store));
    const c = cmds[offset++];
    if (!c) break;
    if (c.error) {
      out.push({ line: c.line, head: c.head, kind: 'error', text: c.error });
      continue;
    }
    let failed = false;
    const hadTemp = !!st.temp;
    for (const a of c.actions) {
      const err = await apply(store, a, st, c.notes, c.line, c.head);
      if (err) {
        out.push({ line: c.line, head: c.head, kind: 'error', text: err });
        failed = true;
        break;
      }
    }
    // TEMPORARY 的設定只用於緊接著的那一個程序
    if (hadTemp && c.actions.some((a) => a.t === 'analysis')) st.temp = null;
    if (!failed) out.push({ line: c.line, head: c.head, kind: 'ok', text: tx(DONE[c.actions[0]?.t ?? 'noop']) + (c.actions.length > 1 ? tx(' ({0} actions)', c.actions.length) : '') });
    for (const n of new Set(c.notes)) out.push({ line: c.line, head: c.head, kind: 'note', text: n });
  }
  // 與最後的設定相同的結果改為跟隨全域設定；不同的則把當時的設定固定在結果上（SPSS 逐段生效的行為）
  const final = store.currentScope();
  for (const b of st.created) {
    if (!store.block(b.id)) continue;
    if (sameScope(b.scope, final)) store.setBlockScope(b.id, null, false);
    else out.push({ line: b.line, head: b.head, kind: 'note', text: tx('This result is pinned to the settings in effect when this line ran ({0}) and does not follow later changes; you can unpin it on the result card', store.describeScope(b.scope)) });
  }
  if (!out.length) out.push({ line: 1, head: '', kind: 'error', text: tx('No commands to run. End each command with a period.') });
  return out;
}
