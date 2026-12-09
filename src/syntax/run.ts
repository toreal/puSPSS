// 把解析後的 SPSS 語法套用到 Store。
import { ANALYSIS_BY_ID, build } from '../analyses/defs';
import type { Store } from '../data/store';
import { parseSyntax, type Action, type VarInfo } from './spss';

export interface SyntaxMessage {
  line: number;
  head: string;
  kind: 'ok' | 'error' | 'note';
  text: string;
}

const varInfo = (store: Store): VarInfo[] => store.ds.vars.map((v) => ({ name: v.name, numeric: v.type === 'numeric', nominal: v.measure === 'nominal' }));

function apply(store: Store, a: Action): string | null {
  switch (a.t) {
    case 'analysis': {
      const def = ANALYSIS_BY_ID[a.defId];
      const id = store.addAnalysisWith(a.defId, a.slots, a.opts);
      const b = store.block(id);
      const built = b && b.kind === 'analysis' ? build(def, b.options) : null;
      if (built?.kind === 'incomplete') {
        store.removeBlock(id);
        return built.message;
      }
      return null;
    }
    case 'split':
      return store.setSplit(a.vars.map((n) => store.varByName(n)!.id), a.mode);
    case 'weight':
      return store.setWeight(a.name === null ? null : store.varByName(a.name)!.id);
    case 'filter':
      return store.setFilter(a.expr === null ? { ...store.filter, enabled: false } : { expr: a.expr, enabled: true });
    case 'sort':
      store.sortBy(a.keys.map((k) => ({ id: store.varByName(k.name)!.id, desc: k.desc })));
      return null;
    case 'compute': {
      const old = store.varByName(a.name);
      // IF 指令：條件成立的觀察值才指定新值，其餘保留原值（新變數則為遺漏值）；一次性套用
      if (a.cond !== undefined) return store.computeWhere(a.name, a.expr, a.cond);
      // 算式用到目標變數自己（例如 COMPUTE x = x + 1）：先算出數值再覆蓋，避免自我參照的規則
      if (old && !old.transform && store.exprUses(a.expr, old.name)) return store.computeWhere(a.name, a.expr, null);
      return store.setTransformVariable(old?.id ?? null, a.name, { kind: 'compute', expr: a.expr });
    }
    case 'recode': {
      for (let i = 0; i < a.sources.length; i++) {
        const src = store.varByName(a.sources[i])!;
        const err = a.into.length ? store.setTransformVariable(store.varByName(a.into[i])?.id ?? null, a.into[i], { kind: 'recode', source: src.id, rules: a.rules }) : store.recodeInPlace(src.id, a.rules);
        if (err) return err;
      }
      return null;
    }
    case 'text':
      if (a.text.trim()) store.addText(undefined, a.text.trim());
      return null;
    case 'noop':
      return null;
  }
}

const DONE: Record<Action['t'], string> = {
  analysis: '已加入結果',
  split: '已設定分割檔案',
  weight: '已設定加權',
  filter: '已設定篩選',
  sort: '已排序',
  compute: '已計算變數',
  recode: '已重新編碼',
  text: '已加入文字',
  noop: '已略過（本系統不需要這個指令）',
};

/** 依序執行語法；某個指令失敗時繼續執行後面的指令，並回報每個指令的結果 */
export function runSyntax(src: string, store: Store): SyntaxMessage[] {
  const out: SyntaxMessage[] = [];
  let analyses = 0;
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
    for (const a of c.actions) {
      const err = apply(store, a);
      if (err) {
        out.push({ line: c.line, head: c.head, kind: 'error', text: err });
        failed = true;
        break;
      }
      if (a.t === 'analysis') analyses++;
      else if (analyses && (a.t === 'split' || a.t === 'weight' || a.t === 'filter')) {
        c.notes.push('本系統的結果會隨資料設定即時更新：分割、加權與篩選是全域設定，變更後前面已產生的結果也會跟著重算');
      }
    }
    if (!failed) out.push({ line: c.line, head: c.head, kind: 'ok', text: DONE[c.actions[0]?.t ?? 'noop'] + (c.actions.length > 1 ? `（${c.actions.length} 項）` : '') });
    for (const n of new Set(c.notes)) out.push({ line: c.line, head: c.head, kind: 'note', text: n });
  }
  if (!out.length) out.push({ line: 1, head: '', kind: 'error', text: '沒有可執行的指令。每個指令請以句點結尾。' });
  return out;
}
