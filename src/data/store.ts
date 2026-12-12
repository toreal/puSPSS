// 應用程式狀態：資料集、轉換、篩選、分析區塊與設定。
import { ANALYSIS_BY_ID, build, defaultOptions } from '../analyses/defs';
import { friendlyError, type FriendlyError } from '../analyses/errors';
import type { AnalysisOptions } from '../analyses/types';
import type { CaseScope, ComputeEngine, DataOp, EngineInfo, EngineVarMeta, ProgressEvent, RItem, RunResult, SavData } from '../engine/types';
import { datasetFromSav } from './io';
import { DEFAULT_FORMAT, type FormatSettings } from '../results/format';
import { ExprError, compile, parseDate } from './expr';
import {
  MAX_ROWS,
  MAX_VARS,
  emptyDataset,
  newId,
  parseCell,
  uniqueName,
  validateName,
  type CellValue,
  type Dataset,
  type RecodeRule,
  type Transform,
  type Variable,
} from './model';
import { mergeCases, mergeVariables } from './merge';
import { evalFilter, evalTransform, recodeValue } from './transforms';
import { dictFor, getLang, subscribeLang, tx } from '../i18n';

export interface AnalysisBlock {
  kind: 'analysis';
  id: string;
  defId: string;
  options: AnalysisOptions;
  result?: RunResult;
  status: 'idle' | 'running' | 'stale' | 'incomplete';
  message?: string;
  error?: FriendlyError;
  /** 使用者改寫的圖表標題：原始標題（或圖名） -> 新標題 */
  captions?: Record<string, string>;
  /**
   * 這個結果專用的觀察值設定（SPSS 語法逐段執行時，每個程序採用當時的分割、加權與篩選）。
   * 有設定時取代全域設定；split、weight 為變數 id，filter 為篩選算式。
   */
  scope?: BlockScope;
}

export interface BlockScope {
  split: string[];
  splitMode: SplitMode;
  weight: string | null;
  filter: string | null;
}

export interface TextBlock {
  kind: 'text';
  id: string;
  text: string;
}

export type Block = AnalysisBlock | TextBlock;

export interface Settings extends FormatSettings {
  showSyntax: boolean;
  showExplain: boolean;
  showValueLabels: boolean;
}

export const DEFAULT_SETTINGS: Settings = { ...DEFAULT_FORMAT, showSyntax: false, showExplain: true, showValueLabels: false };

export interface FilterState {
  expr: string;
  enabled: boolean;
}

interface Snapshot {
  vars: Variable[];
  cols: Record<string, CellValue[]>;
  nrow: number;
  filter: FilterState;
  split: string[];
  splitMode: SplitMode;
  weight: string | null;
}

export type SplitMode = 'separate' | 'compare';

export interface EngineStatus {
  state: 'idle' | 'loading' | 'ready' | 'error';
  progress?: ProgressEvent;
  info?: EngineInfo;
  error?: string;
}

const UNDO_LIMIT = 100;

export class Store {
  ds: Dataset = emptyDataset();
  filter: FilterState = { expr: '', enabled: false };
  filterMask: boolean[] | null = null;
  filterError: string | null = null;
  /** 分割檔案：分組變數的 id；空陣列表示不分割 */
  split: string[] = [];
  /** 分割檔案的輸出方式：separate 依群組組織輸出；compare 比較群組（併在同一張表） */
  splitMode: SplitMode = 'separate';
  /** 加權觀察值：加權變數的 id；null 表示不加權 */
  weight: string | null = null;
  transformErrors: Record<string, string> = {};
  blocks: Block[] = [];
  settings: Settings = { ...DEFAULT_SETTINGS };
  activeBlock: string | null = null;
  fileName = tx('Untitled');
  dirty = false;
  engineStatus: EngineStatus = { state: 'idle' };
  toast: { text: string; kind: 'info' | 'error' } | null = null;
  /** 「貼上語法」產生、等待語法視窗接手的 SPSS 語法；null 表示沒有 */
  pendingSyntax: string | null = null;

  private engine: ComputeEngine | null = null;
  private engineFactory: (() => ComputeEngine) | null = null;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private listeners = new Set<() => void>();
  private sent = new Map<string, CellValue[]>();
  private sentMeta = '';
  private sentLang: string | null = null;
  private sentMask: boolean[] | null | undefined = undefined;
  private sentCase = '';
  private rerunTimer: ReturnType<typeof setTimeout> | null = null;
  private blockTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private tokens = new Map<string, number>();
  version = 0;

  // ---- 訂閱 --------------------------------------------------------------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  emit() {
    this.version++;
    for (const l of this.listeners) l();
  }
  notify(text: string, kind: 'info' | 'error' = 'info') {
    this.toast = { text, kind };
    this.emit();
    setTimeout(() => {
      if (this.toast?.text === text) {
        this.toast = null;
        this.emit();
      }
    }, kind === 'error' ? 6000 : 3000);
  }

  // ---- 計算引擎 ----------------------------------------------------------
  /** 傳入建立引擎的函數時，啟動失敗後可以用 retryEngine() 重新啟動，不必重新整理頁面 */
  async attachEngine(engine: ComputeEngine | (() => ComputeEngine)) {
    if (typeof engine === 'function') {
      this.engineFactory = engine;
      engine = engine();
    }
    this.engine = engine;
    this.resetSent();
    this.engineStatus = { state: 'loading' };
    this.emit();
    try {
      const info = await engine.init((p) => {
        this.engineStatus = { state: 'loading', progress: p };
        this.emit();
      });
      this.engineStatus = { state: 'ready', info };
      this.emit();
      this.rerunStale();
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      // 瀏覽器對連線失敗只給「Failed to fetch」之類的訊息，換成看得懂的說明
      const network = e instanceof TypeError && /fetch|network|load failed/i.test(msg);
      this.engineStatus = {
        state: 'error',
        error: (network ? tx('The connection was lost while downloading the R runtime (the network is down, or the server hosting the page has stopped). Check your connection and click “Retry”.') : msg).replace(tx('Check your network connection and reload the page; save the project file before reloading.'), tx('Check your network connection and click “Retry”.')),
      };
      this.emit();
    }
  }

  get canRetryEngine() {
    return this.engineFactory !== null && this.engineStatus.state === 'error';
  }

  /** 引擎啟動失敗後重新啟動；資料與分析設定都保留，啟動後自動重算 */
  retryEngine() {
    if (!this.canRetryEngine) return;
    for (const b of this.blocks) if (b.kind === 'analysis' && b.status !== 'incomplete') this.patchBlock(b.id, { status: 'stale' });
    void this.attachEngine(this.engineFactory!);
  }

  private resetSent() {
    this.sent = new Map();
    this.sentMeta = '';
    this.sentLang = null;
    this.sentMask = undefined;
    this.sentCase = '';
  }

  engineMeta(): EngineVarMeta[] {
    return this.ds.vars.map((v) => ({
      id: v.id,
      name: v.name,
      type: v.type,
      measure: v.measure,
      label: v.label,
      valueLabels: v.valueLabels,
      missing: v.missing,
      decimals: v.decimals,
    }));
  }

  private async syncEngine() {
    if (!this.engine) return;
    const lang = getLang();
    if (lang !== this.sentLang) {
      await this.engine.setLang(dictFor(lang));
      this.sentLang = lang;
    }
    const changed = this.ds.vars.filter((v) => this.sent.get(v.id) !== this.ds.cols[v.id]).map((v) => ({ id: v.id, values: this.ds.cols[v.id] }));
    const vars = this.engineMeta();
    const mask = this.filter.enabled ? this.filterMask : null;
    const metaKey = JSON.stringify(vars);
    const split = this.splitNames;
    const weight = this.weightName;
    const caseKey = JSON.stringify([split, weight, this.splitMode]);
    if (!changed.length && metaKey === this.sentMeta && mask === this.sentMask && caseKey === this.sentCase) return;
    await this.engine.sync({ changed, ids: vars.map((v) => v.id), vars, filter: mask, split, weight, splitMode: this.splitMode });
    this.sent = new Map(this.ds.vars.map((v) => [v.id, this.ds.cols[v.id]]));
    this.sentMeta = metaKey;
    this.sentMask = mask;
    this.sentCase = caseKey;
  }

  get engineRef(): ComputeEngine | null {
    return this.engine;
  }

  /** 匯出 .sav 前確保 R 端資料為最新 */
  async ensureSynced() {
    await this.syncEngine();
  }

  // ---- 復原／重做 --------------------------------------------------------
  private snapshot(): Snapshot {
    return { vars: this.ds.vars, cols: this.ds.cols, nrow: this.ds.nrow, filter: this.filter, split: this.split, splitMode: this.splitMode, weight: this.weight };
  }
  private restore(s: Snapshot) {
    this.ds = { vars: s.vars, cols: s.cols, nrow: s.nrow };
    this.filter = s.filter;
    // 分組或加權變數被刪除、或加權變數不再是數值時，自動解除設定
    this.split = s.split.filter((id) => s.vars.some((v) => v.id === id));
    this.splitMode = s.splitMode;
    this.weight = s.vars.some((v) => v.id === s.weight && v.type === 'numeric') ? s.weight : null;
  }
  private batchDepth = 0;
  private batchPushed = false;
  /** 把 fn 裡的多次變更合併成一個復原步驟（語法的 DO IF、LOOP 使用） */
  batch<T>(fn: () => T): T {
    if (this.batchDepth++ === 0) this.batchPushed = false;
    try {
      return fn();
    } finally {
      this.batchDepth--;
    }
  }
  private commit(next: Partial<Snapshot>) {
    if (!(this.batchDepth > 0 && this.batchPushed)) {
      this.undoStack.push(this.snapshot());
      if (this.batchDepth > 0) this.batchPushed = true;
    }
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.restore({ ...this.snapshot(), ...next });
    this.afterDataChange();
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snapshot());
    this.restore(s);
    this.afterDataChange();
  }
  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snapshot());
    this.restore(s);
    this.afterDataChange();
  }

  private afterDataChange() {
    this.recompute();
    this.dirty = true;
    this.markStale();
    this.emit();
  }

  /** 重算所有以規則保存的變數與篩選遮罩 */
  private recompute() {
    const errors: Record<string, string> = {};
    let cols = this.ds.cols;
    for (let pass = 0; pass < 2; pass++) {
      for (const v of this.ds.vars) {
        if (!v.transform) continue;
        try {
          const out = evalTransform(v.transform, { ...this.ds, cols }, cols, v.name);
          const old = cols[v.id];
          const same = old && old.length === out.length && out.every((x, i) => x === old[i]);
          if (!same) cols = { ...cols, [v.id]: out };
          delete errors[v.id];
        } catch (e) {
          errors[v.id] = (e as Error).message;
        }
      }
    }
    this.ds = { ...this.ds, cols };
    this.transformErrors = errors;
    this.filterMask = null;
    this.filterError = null;
    if (this.filter.enabled && this.filter.expr.trim()) {
      try {
        this.filterMask = evalFilter(this.filter.expr, this.ds);
      } catch (e) {
        this.filterError = (e as Error).message;
      }
    }
  }

  get splitNames(): string[] {
    return this.split.map((id) => this.variable(id)?.name).filter((n): n is string => !!n);
  }
  get weightName(): string | null {
    return (this.weight && this.variable(this.weight)?.name) || null;
  }

  /** 分割檔案：之後每個分析都依這些變數的組別各做一次；傳入空陣列則解除 */
  setSplit(ids: string[], mode: SplitMode = 'separate'): string | null {
    const list = [...new Set(ids)].filter((id) => this.variable(id));
    if (list.length > 3) return tx('At most 3 grouping variables are allowed');
    this.commit({ split: list, splitMode: list.length ? mode : 'separate' });
    return null;
  }

  /** 加權觀察值（次數加權）；傳入 null 則解除 */
  setWeight(id: string | null): string | null {
    if (id !== null) {
      const v = this.variable(id);
      if (!v) return tx('Variable not found');
      if (v.type !== 'numeric') return tx('The weight variable must be numeric');
    }
    this.commit({ weight: id });
    return null;
  }

  get selectedCount(): number {
    return this.filterMask ? this.filterMask.reduce((s, b) => s + (b ? 1 : 0), 0) : this.ds.nrow;
  }

  // ---- 資料編輯 ----------------------------------------------------------
  variable(id: string) {
    return this.ds.vars.find((v) => v.id === id);
  }
  varByName(name: string) {
    return this.ds.vars.find((v) => v.name === name);
  }

  replaceDataset(ds: Dataset, fileName: string) {
    this.ds = ds;
    this.filter = { expr: '', enabled: false };
    this.split = [];
    this.splitMode = 'separate';
    this.weight = null;
    this.undoStack = [];
    this.redoStack = [];
    this.blocks = [];
    this.activeBlock = null;
    this.fileName = fileName;
    this.recompute();
    this.dirty = false;
    this.emit();
  }

  /** 設定多個儲存格；row 超出目前列數時自動新增列 */
  setCells(changes: { row: number; id: string; text?: string; value?: CellValue }[]): boolean {
    if (!changes.length) return false;
    const maxRow = Math.max(...changes.map((c) => c.row));
    if (maxRow >= MAX_ROWS) {
      this.notify(tx('The data are limited to {0} rows; the excess data were not added.', MAX_ROWS.toLocaleString()), 'error');
      changes = changes.filter((c) => c.row < MAX_ROWS);
      if (!changes.length) return false;
    }
    const nrow = Math.max(this.ds.nrow, Math.min(maxRow, MAX_ROWS - 1) + 1);
    const cols = { ...this.ds.cols };
    const touched = new Set<string>();
    const extend = (id: string) => {
      if (!touched.has(id)) {
        cols[id] = cols[id].slice();
        touched.add(id);
      }
      while (cols[id].length < nrow) cols[id].push(null);
    };
    if (nrow > this.ds.nrow) for (const v of this.ds.vars) extend(v.id);
    let rejected = 0;
    let changed = false;
    for (const c of changes) {
      const v = this.variable(c.id);
      if (!v || v.transform) continue;
      extend(c.id);
      let value: CellValue;
      if (c.text !== undefined) {
        value = parseCell(c.text, v.type);
        if (value === null && c.text.trim() !== '') rejected++;
      } else value = c.value ?? null;
      if (cols[c.id][c.row] !== value) changed = true;
      cols[c.id][c.row] = value;
    }
    if (!changed && nrow === this.ds.nrow) return false; // 沒有實際變更就不佔用復原步驟
    this.commit({ cols, nrow });
    if (rejected) this.notify(tx('{0} cell(s) were not numeric and were set to missing. To enter text, first change the type to “Text” in Variable View.', rejected), 'error');
    return true;
  }

  insertRow(at: number) {
    if (this.ds.nrow >= MAX_ROWS) return this.notify(tx('The data are limited to {0} rows.', MAX_ROWS.toLocaleString()), 'error');
    const cols: Record<string, CellValue[]> = {};
    for (const v of this.ds.vars) {
      const c = this.ds.cols[v.id].slice();
      c.splice(at, 0, null);
      cols[v.id] = c;
    }
    this.commit({ cols, nrow: this.ds.nrow + 1 });
  }

  deleteRows(rows: number[]) {
    const drop = new Set(rows.filter((r) => r < this.ds.nrow));
    if (!drop.size) return;
    const cols: Record<string, CellValue[]> = {};
    for (const v of this.ds.vars) cols[v.id] = this.ds.cols[v.id].filter((_, i) => !drop.has(i));
    this.commit({ cols, nrow: this.ds.nrow - drop.size });
  }

  addVariable(init: Partial<Variable> = {}, values?: CellValue[], at?: number): Variable | null {
    if (this.ds.vars.length >= MAX_VARS) {
      this.notify(tx('The number of variables is limited to {0}.', MAX_VARS), 'error');
      return null;
    }
    const names = this.ds.vars.map((v) => v.name);
    const v: Variable = {
      id: newId(),
      name: uniqueName(init.name ?? tx('var{0}', this.ds.vars.length + 1), names),
      type: init.type ?? 'numeric',
      measure: init.measure ?? 'continuous',
      label: init.label ?? '',
      valueLabels: init.valueLabels ?? [],
      missing: init.missing ?? [],
      decimals: init.decimals ?? 2,
      transform: init.transform,
    };
    const col = values ? values.slice(0, this.ds.nrow) : [];
    while (col.length < this.ds.nrow) col.push(null);
    const vars = this.ds.vars.slice();
    vars.splice(at ?? vars.length, 0, v);
    this.commit({ vars, cols: { ...this.ds.cols, [v.id]: col } });
    return v;
  }

  deleteVariable(id: string) {
    const v = this.variable(id);
    if (!v) return;
    const dependents = this.ds.vars.filter((x) => x.transform && 'source' in x.transform && x.transform.source === id);
    const cols = { ...this.ds.cols };
    delete cols[id];
    // 依賴它的重新編碼／反向計分變數改為一般變數（保留現有數值）
    const vars = this.ds.vars.filter((x) => x.id !== id).map((x) => (dependents.includes(x) ? { ...x, transform: undefined } : x));
    for (const b of this.blocks) if (b.kind === 'analysis') this.renameInOptions(b.options, v.name, null);
    this.commit({ vars, cols });
  }

  /** 修改變數屬性；回傳錯誤訊息或 null */
  updateVariable(id: string, patch: Partial<Omit<Variable, 'id'>>): string | null {
    const v = this.variable(id);
    if (!v) return tx('Variable not found');
    let cols = this.ds.cols;
    if (patch.name !== undefined && patch.name !== v.name) {
      const err = validateName(patch.name, this.ds.vars.filter((x) => x.id !== id).map((x) => x.name));
      if (err) return err;
      patch = { ...patch, name: patch.name.trim() };
      for (const b of this.blocks) if (b.kind === 'analysis') this.renameInOptions(b.options, v.name, patch.name!);
    }
    if (patch.type !== undefined && patch.type !== v.type) {
      const old = cols[id];
      const conv = patch.type === 'numeric' ? old.map((x) => (x === null ? null : parseCell(String(x), 'numeric'))) : old.map((x) => (x === null ? null : String(x)));
      cols = { ...cols, [id]: conv };
      if (patch.type !== 'numeric' && patch.measure === undefined && v.measure === 'continuous') patch = { ...patch, measure: 'nominal' };
      if (patch.type === 'numeric') {
        const lost = old.filter((x, i) => x !== null && conv[i] === null).length;
        if (lost) this.notify(tx('{0} value(s) could not be converted to numbers and were set to missing (click Undo to revert).', lost), 'error');
      }
    }
    if (patch.measure === 'continuous' && (patch.type ?? v.type) !== 'numeric') return tx('Text or date variables cannot be set to the continuous measurement level');
    const vars = this.ds.vars.map((x) => (x.id === id ? { ...x, ...patch } : x));
    this.commit({ vars, cols });
    return null;
  }

  private renameInOptions(o: AnalysisOptions, from: string, to: string | null) {
    for (const k of Object.keys(o.slots)) {
      const val = o.slots[k] as unknown[];
      o.slots[k] = val
        .map((x) => {
          if (typeof x === 'string') return x === from ? to : x;
          const p = x as { i1: string | null; i2: string | null };
          return { i1: p.i1 === from ? to : p.i1, i2: p.i2 === from ? to : p.i2 };
        })
        .filter((x) => x !== null) as never;
    }
  }

  moveVariable(id: string, dir: -1 | 1) {
    const i = this.ds.vars.findIndex((v) => v.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= this.ds.vars.length) return;
    const vars = this.ds.vars.slice();
    [vars[i], vars[j]] = [vars[j], vars[i]];
    this.commit({ vars });
  }

  /** 依單一或多個變數排序（穩定排序；遺漏值排最後） */
  sortBy(keys: { id: string; desc: boolean }[]) {
    if (!keys.length) return;
    const idx = Array.from({ length: this.ds.nrow }, (_, i) => i);
    const ks = keys.map((k) => ({ col: this.ds.cols[k.id], desc: k.desc })).filter((k) => k.col);
    idx.sort((a, b) => {
      for (const k of ks) {
        const x = k.col[a], y = k.col[b];
        if (x === y) continue;
        if (x === null) return 1;
        if (y === null) return -1;
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'zh-Hant');
        if (c !== 0) return k.desc ? -c : c;
      }
      return a - b;
    });
    const cols: Record<string, CellValue[]> = {};
    for (const v of this.ds.vars) {
      const c = this.ds.cols[v.id];
      cols[v.id] = idx.map((i) => c[i]);
    }
    this.commit({ cols });
  }

  setFilter(filter: FilterState): string | null {
    if (filter.enabled && filter.expr.trim()) {
      try {
        evalFilter(filter.expr, this.ds);
      } catch (e) {
        return e instanceof ExprError ? e.message : String(e);
      }
    }
    this.commit({ filter });
    return null;
  }

  // ---- 合併檔案 ----------------------------------------------------------
  /** 新增觀察值：把另一個資料集的列接在後面，以變數名稱配對。回傳錯誤訊息或 null */
  addCases(other: Dataset): string | null {
    const res = mergeCases(this.ds, other);
    if ('error' in res) return res.error;
    this.commit({ vars: res.ds.vars, cols: res.ds.cols, nrow: res.ds.nrow });
    this.notify(tx('Added {0} case(s){1}. Click Undo to revert.', res.appended.toLocaleString(), res.added.length ? tx(', plus {0} new variable(s) ({1}{2})', res.added.length, res.added.slice(0, 5).join(tx(', ')), res.added.length > 5 ? '…' : '') : ''));
    return null;
  }

  /** 新增變數：keys 為空時依列的順序合併，否則以索引鍵變數配對。回傳錯誤訊息或 null */
  addVariables(other: Dataset, keys: string[], keepUnmatched: boolean): string | null {
    const res = mergeVariables(this.ds, other, keys, keepUnmatched);
    if ('error' in res) return res.error;
    this.commit({ vars: res.ds.vars, cols: res.ds.cols, nrow: res.ds.nrow });
    const parts = [tx('Added {0} variable(s)', res.added.length)];
    if (keys.length) parts.push(tx('{0} case(s) matched', res.matched.toLocaleString()));
    if (res.unmatched) parts.push(tx('{0} case(s) had no match in the other file (new variables are missing)', res.unmatched.toLocaleString()));
    if (res.appended) parts.push(tx('{0} case(s) appearing only in the other file were also added', res.appended.toLocaleString()));
    if (res.skipped.length) parts.push(tx('skipped {0} variable(s) with duplicate names ({1}{2})', res.skipped.length, res.skipped.slice(0, 5).join(tx(', ')), res.skipped.length > 5 ? '…' : ''));
    this.notify(parts.join(tx('; ')) + tx('. Click Undo to revert.'));
    return null;
  }

  /** 把分析產生的變數（例如集群成員）存成一般變數 */
  saveResultVariable(blockId: string, index: number): string | null {
    const b = this.block(blockId);
    const sv = b && b.kind === 'analysis' && b.result?.ok ? b.result.saved?.[index] : undefined;
    if (!sv) return tx('No result to save was found');
    if (sv.values.length !== this.ds.nrow) return tx('The data changed after the analysis; wait for the analysis to be recomputed before saving');
    const whole = sv.values.every((x) => x === null || Number.isInteger(x));
    const v = this.addVariable({ name: sv.name, label: sv.label, type: 'numeric', measure: whole ? 'nominal' : 'continuous', decimals: whole ? 0 : 3 }, sv.values);
    if (!v) return tx('Cannot add the variable');
    this.notify(tx('Added variable “{0}”. It holds the current analysis result and will not update automatically when the data or options change.', v.name));
    return null;
  }

  // ---- 聚合與重新架構（在 R 端計算） ------------------------------------
  private async runDataOp(op: DataOp): Promise<(SavData & { weighted?: boolean }) | string> {
    if (!this.engine || this.engineStatus.state !== 'ready') return tx('This feature needs the statistics engine; try again once the engine has finished loading');
    try {
      await this.syncEngine();
      const res = await this.engine.dataOp(op);
      if (!res.ok) return dataOpError(res.error);
      return res;
    } catch (e) {
      return String((e as Error).message ?? e);
    }
  }

  /** R 回傳的變數轉成資料集；名稱與目前資料相同的變數沿用原本的標籤、值標籤、遺漏值與測量尺度 */
  private adopt(res: SavData): Dataset {
    const ds = datasetFromSav(res).ds;
    return {
      ...ds,
      vars: ds.vars.map((v) => {
        const old = this.varByName(v.name);
        return old ? { ...v, label: old.label, valueLabels: old.valueLabels, missing: old.missing, measure: old.measure, type: old.type, decimals: old.decimals } : v;
      }),
    };
  }

  /** 聚合：mode 為 replace 時以聚合後的資料取代目前資料（一組一列）；add 時把聚合結果加成新變數。回傳錯誤訊息或 null */
  async aggregate(op: Extract<DataOp, { op: 'aggregate' }>): Promise<string | null> {
    const names = [...op.aggs.map((a) => a.name), ...(op.count ? [op.count] : [])];
    const taken = op.mode === 'add' ? this.ds.vars.map((v) => v.name) : op.by;
    const seen: string[] = [...taken];
    for (const n of names) {
      const err = validateName(n, seen);
      if (err) return tx('New variable “{0}”: {1}', n, err);
      seen.push(n);
    }
    if (op.mode === 'add' && this.ds.vars.length + names.length > MAX_VARS) return tx('The number of variables is limited to {0}', MAX_VARS);
    const res = await this.runDataOp(op);
    if (typeof res === 'string') return res;
    const out = this.adopt(res);
    if (op.mode === 'replace') {
      this.commit({ vars: out.vars, cols: out.cols, nrow: out.nrow, filter: { expr: '', enabled: false } });
      this.notify(tx('Aggregated into {0} row(s){1}. Click Undo to return to the original data.', out.nrow.toLocaleString(), res.weighted ? tx(' (statistics are weighted)') : ''));
    } else {
      if (out.nrow !== this.ds.nrow) return tx('The data changed during the calculation; please try again');
      this.commit({ vars: [...this.ds.vars, ...out.vars], cols: { ...this.ds.cols, ...out.cols } });
      this.notify(tx('Added {0} aggregated variable(s). They hold the current calculation result and will not update automatically when the data change.', out.vars.length));
    }
    return null;
  }

  /** 重新架構（寬轉長、長轉寬）：以轉換後的資料取代目前資料，可復原。回傳錯誤訊息或 null */
  async restructure(op: Extract<DataOp, { op: 'tolong' | 'towide' | 'transpose' }>): Promise<string | null> {
    if (op.op === 'tolong') {
      const targets = op.stacks?.length ? op.stacks.map((s) => s.name) : [op.valueName ?? ''];
      const seen = [...op.keep];
      for (const n of [op.indexName, ...targets]) {
        const err = validateName(n, seen);
        if (err) return tx('“{0}”: {1}', n, err);
        seen.push(n);
      }
    }
    const res = await this.runDataOp(op);
    if (typeof res === 'string') return res;
    if (res.vars.length > MAX_VARS) return tx('The converted data would have {0} variables, more than the limit of {1}', res.vars.length, MAX_VARS);
    if (res.n > MAX_ROWS) return tx('The converted data would have {0} rows, more than the limit of {1} rows', res.n.toLocaleString(), MAX_ROWS.toLocaleString());
    const out = this.adopt(res);
    this.commit({ vars: out.vars, cols: out.cols, nrow: out.nrow, filter: { expr: '', enabled: false } });
    this.notify(tx('Restructured into {0} rows and {1} variables. Click Undo to return to the original data.', out.nrow.toLocaleString(), out.vars.length));
    return null;
  }

  // ---- 轉換 --------------------------------------------------------------
  /** 新增或修改以規則保存的變數；回傳錯誤訊息或 null */
  setTransformVariable(existingId: string | null, name: string, transform: Transform, extra: Partial<Variable> = {}): string | null {
    const others = this.ds.vars.filter((v) => v.id !== existingId).map((v) => v.name);
    const err = validateName(name, others);
    if (err) return err;
    let values: CellValue[];
    try {
      values = evalTransform(transform, this.ds, this.ds.cols, name.trim());
    } catch (e) {
      return (e as Error).message;
    }
    const numeric = values.every((x) => x === null || typeof x === 'number');
    const isDate = !numeric && values.some((x) => x !== null) && values.every((x) => x === null || parseDate(x) !== null);
    const textType = isDate ? ('date' as const) : ('text' as const);
    if (existingId) {
      const vars = this.ds.vars.map((v) => (v.id === existingId ? { ...v, ...extra, name: name.trim(), transform, type: numeric ? ('numeric' as const) : textType } : v));
      this.commit({ vars, cols: { ...this.ds.cols, [existingId]: values } });
      return null;
    }
    const distinct = new Set(values.filter((x) => x !== null)).size;
    const allInt = values.every((x) => x === null || (typeof x === 'number' && Number.isInteger(x)));
    const v = this.addVariable(
      {
        name: name.trim(),
        type: numeric ? 'numeric' : textType,
        measure: !numeric ? 'nominal' : transform.kind === 'recode' && distinct < 10 ? 'nominal' : transform.kind === 'reverse' ? 'ordinal' : 'continuous',
        decimals: allInt ? 0 : 2,
        transform,
        ...extra,
      },
      values,
    );
    return v ? null : tx('Cannot add the variable');
  }

  /** 逐列計算條件式：true／false，條件含遺漏值而無法判斷時為 null。算式有誤時丟出例外 */
  condValues(expr: string): (boolean | null)[] {
    return evalTransform({ kind: 'compute', expr }, this.ds, this.ds.cols).map((x) => (x === null ? null : typeof x === 'number' ? x !== 0 : x === 'true'));
  }

  /** 逐列計算數值算式（LOOP 的上限等）；不是數值的結果視為遺漏值 */
  numValues(expr: string): (number | null)[] {
    return evalTransform({ kind: 'compute', expr }, this.ds, this.ds.cols).map((x) => (typeof x === 'number' ? x : null));
  }

  /** 算式是否用到某個變數 */
  exprUses(expr: string, name: string): boolean {
    try {
      return compile(expr, this.ds.vars.map((v) => v.name)).vars.includes(name);
    } catch {
      return false;
    }
  }

  /**
   * 以算式的結果指定變數的值（一次性套用，不保存成規則，可復原）；算式可以用到這個變數原本的值。
   * cond 不為 null 時只有條件成立的觀察值會被指定，其餘保留原值（變數不存在時為遺漏值）。
   */
  computeWhere(name: string, expr: string, cond: string | boolean[] | null): string | null {
    const old = this.varByName(name);
    let out: CellValue[];
    let mask: boolean[] | null = null;
    try {
      out = evalTransform({ kind: 'compute', expr }, this.ds, this.ds.cols);
      if (Array.isArray(cond)) mask = cond;
      else if (cond !== null) mask = evalFilter(cond, this.ds);
    } catch (e) {
      return (e as Error).message;
    }
    const base = old ? this.ds.cols[old.id] : null;
    if (mask) out = out.map((x, i) => (mask![i] ? x : base ? (base[i] ?? null) : null));
    if (!old) {
      const err = validateName(name, this.ds.vars.map((v) => v.name));
      if (err) return err;
      const numeric = out.every((x) => x === null || typeof x === 'number');
      const whole = out.every((x) => x === null || (typeof x === 'number' && Number.isInteger(x)));
      return this.addVariable({ name: name.trim(), type: numeric ? 'numeric' : 'text', measure: numeric ? 'continuous' : 'nominal', decimals: whole ? 0 : 2 }, out) ? null : tx('Cannot add the variable');
    }
    if (old.type === 'numeric' && out.some((x) => typeof x === 'string')) return tx('Text cannot be stored in a numeric variable; save to a new variable instead');
    const vars = this.ds.vars.map((x) => (x.id === old.id ? { ...x, transform: undefined } : x));
    this.commit({ vars, cols: { ...this.ds.cols, [old.id]: out } });
    return null;
  }

  /** 重新編碼並覆蓋原變數（一次性套用，可復原） */
  recodeInPlace(id: string, rules: RecodeRule[]): string | null {
    const v = this.variable(id);
    if (!v) return tx('Variable not found');
    if (v.transform) return tx('This variable is computed from a rule; recode into a new variable instead');
    const out = this.ds.cols[id].map((x) => recodeValue(rules, x, v));
    if (v.type === 'numeric' && out.some((x) => typeof x === 'string')) return tx('A numeric variable cannot be recoded into text; recode into a new variable instead');
    this.commit({ cols: { ...this.ds.cols, [id]: out } });
    return null;
  }

  // ---- 分析區塊 ----------------------------------------------------------
  block(id: string | null) {
    return this.blocks.find((b) => b.id === id);
  }

  addAnalysis(defId: string) {
    const def = ANALYSIS_BY_ID[defId];
    const b: AnalysisBlock = { kind: 'analysis', id: newId(), defId, options: defaultOptions(def), status: 'incomplete' };
    const built = build(def, b.options);
    if (built.kind === 'incomplete') b.message = built.message;
    this.blocks = [...this.blocks, b];
    this.activeBlock = b.id;
    this.dirty = true;
    this.emit();
  }

  /** 以指定的變數與選項新增分析並立即計算（語法視窗使用）；不開啟對話框 */
  addAnalysisWith(defId: string, slots: AnalysisOptions['slots'], opts: AnalysisOptions['opts'], scope?: BlockScope): string {
    const def = ANALYSIS_BY_ID[defId];
    const options = defaultOptions(def);
    for (const k of Object.keys(slots)) if (k in options.slots) options.slots[k] = slots[k];
    for (const k of Object.keys(opts)) if (k in options.opts) options.opts[k] = opts[k];
    const b: AnalysisBlock = { kind: 'analysis', id: newId(), defId, options, status: 'stale', ...(scope ? { scope } : {}) };
    this.blocks = [...this.blocks, b];
    this.dirty = true;
    this.emit();
    void this.runBlock(b.id);
    return b.id;
  }

  /** 把語法送到語法視窗（視窗會自動開啟並把語法接在原有內容後面） */
  pasteSyntax(text: string) {
    this.pendingSyntax = (this.pendingSyntax ? this.pendingSyntax + '\n' : '') + text;
    this.emit();
  }
  takePendingSyntax(): string | null {
    const t = this.pendingSyntax;
    this.pendingSyntax = null;
    return t;
  }

  /** 目前的全域觀察值設定，寫成 BlockScope 的形式 */
  currentScope(): BlockScope {
    return { split: [...this.split], splitMode: this.splitMode, weight: this.weight, filter: this.filter.enabled && this.filter.expr.trim() ? this.filter.expr : null };
  }

  /** 設定或解除（null）某個結果專用的觀察值設定；rerun 為 false 時不重算（設定與全域相同時使用） */
  setBlockScope(id: string, scope: BlockScope | null, rerun = true) {
    const b = this.block(id);
    if (!b || b.kind !== 'analysis') return;
    this.blocks = this.blocks.map((x) => {
      if (x.id !== id || x.kind !== 'analysis') return x;
      const { scope: _old, ...rest } = x;
      return scope ? { ...rest, scope } : rest;
    });
    this.dirty = true;
    this.emit();
    if (rerun) void this.runBlock(id);
  }

  /** 結果專用設定的文字說明（顯示在結果卡片上） */
  describeScope(sc: BlockScope): string {
    const name = (id: string) => this.variable(id)?.name ?? tx('(deleted variable)');
    const parts: string[] = [];
    parts.push(sc.split.length ? tx('Split by {0}{1}', sc.split.map(name).join(tx(', ')), sc.splitMode === 'compare' ? tx(' (compare groups)') : '') : tx('No split'));
    parts.push(sc.weight ? tx('Weight by {0}', name(sc.weight)) : tx('No weight'));
    parts.push(sc.filter ? tx('Filter {0}', sc.filter) : tx('No filter'));
    return parts.join(tx('; '));
  }

  private engineScope(sc: BlockScope): CaseScope {
    let filter: boolean[] | null = null;
    if (sc.filter) filter = evalFilter(sc.filter, this.ds);
    const w = sc.weight ? this.variable(sc.weight) : undefined;
    return {
      split: sc.split.map((id) => this.variable(id)?.name).filter((n): n is string => !!n),
      splitMode: sc.splitMode,
      weight: w && w.type === 'numeric' ? w.name : null,
      filter,
    };
  }

  addText(after?: string, text = '') {
    const b: TextBlock = { kind: 'text', id: newId(), text };
    const i = after ? this.blocks.findIndex((x) => x.id === after) : -1;
    const blocks = this.blocks.slice();
    blocks.splice(i < 0 ? blocks.length : i + 1, 0, b);
    this.blocks = blocks;
    this.dirty = true;
    this.emit();
  }

  setText(id: string, text: string) {
    this.blocks = this.blocks.map((b) => (b.id === id && b.kind === 'text' ? { ...b, text } : b));
    this.dirty = true;
    this.emit();
  }

  removeBlock(id: string) {
    this.blocks = this.blocks.filter((b) => b.id !== id);
    if (this.activeBlock === id) this.activeBlock = null;
    this.dirty = true;
    this.emit();
  }

  moveBlock(id: string, dir: -1 | 1) {
    const i = this.blocks.findIndex((b) => b.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= this.blocks.length) return;
    const blocks = this.blocks.slice();
    [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
    this.blocks = blocks;
    this.dirty = true;
    this.emit();
  }

  setActive(id: string | null) {
    this.activeBlock = id;
    this.emit();
  }

  /** 選項變更後即時重算，不需按「確定」 */
  updateOptions(id: string, fn: (o: AnalysisOptions) => void) {
    const b = this.block(id);
    if (!b || b.kind !== 'analysis') return;
    const options: AnalysisOptions = { slots: { ...b.options.slots }, opts: { ...b.options.opts } };
    fn(options);
    this.patchBlock(id, { options, status: 'stale' });
    this.dirty = true;
    this.emit();
    const old = this.blockTimers.get(id);
    if (old) clearTimeout(old);
    this.blockTimers.set(id, setTimeout(() => void this.runBlock(id), 250));
  }

  /** 改寫圖表標題；傳入空字串則恢復原本的標題 */
  setCaption(id: string, key: string, text: string) {
    const b = this.block(id);
    if (!b || b.kind !== 'analysis') return;
    const captions = { ...(b.captions ?? {}) };
    if (text.trim()) captions[key] = text.trim();
    else delete captions[key];
    this.patchBlock(id, { captions });
    this.dirty = true;
    this.emit();
  }

  private patchBlock(id: string, patch: Partial<AnalysisBlock>) {
    this.blocks = this.blocks.map((b) => (b.id === id && b.kind === 'analysis' ? { ...b, ...patch } : b));
  }

  private markStale() {
    let any = false;
    this.blocks = this.blocks.map((b) => {
      if (b.kind !== 'analysis') return b;
      any = true;
      return { ...b, status: 'stale' as const };
    });
    if (!any) return;
    if (this.rerunTimer) clearTimeout(this.rerunTimer);
    this.rerunTimer = setTimeout(() => this.rerunStale(), 600);
  }

  rerunStale() {
    for (const b of this.blocks) if (b.kind === 'analysis' && (b.status === 'stale' || (b.status === 'incomplete' && !b.message))) void this.runBlock(b.id);
  }

  rerunAll() {
    for (const b of this.blocks) if (b.kind === 'analysis') void this.runBlock(b.id);
  }

  async runBlock(id: string) {
    const b = this.block(id);
    if (!b || b.kind !== 'analysis') return;
    const def = ANALYSIS_BY_ID[b.defId];
    if (!def) return;
    const built = build(def, b.options);
    if (built.kind === 'incomplete') {
      this.patchBlock(id, { status: 'incomplete', message: built.message, result: undefined, error: undefined });
      this.emit();
      return;
    }
    if (!this.engine || this.engineStatus.state !== 'ready') {
      this.patchBlock(id, { status: 'stale', message: undefined });
      this.emit();
      return;
    }
    const token = (this.tokens.get(id) ?? 0) + 1;
    this.tokens.set(id, token);
    this.patchBlock(id, { status: 'running', message: undefined });
    this.emit();
    let result: RunResult;
    try {
      await this.syncEngine();
      const scope = b.scope ? this.engineScope(b.scope) : undefined;
      result = built.kind === 'jmv' ? await this.engine.run(scope ? { ...built.req, scope } : built.req) : await this.engine.chart(scope ? { ...built.spec, scope } : built.spec);
    } catch (e) {
      result = { ok: false, error: String((e as Error).message ?? e) };
    }
    if (this.tokens.get(id) !== token) return; // 已有較新的請求
    if (result.ok) localizeGroupErrors(result.items);
    this.patchBlock(id, { status: 'idle', result, error: result.ok ? undefined : friendlyError(result.error) });
    this.emit();
  }

  setSettings(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    this.dirty = true;
    this.emit();
  }

  labels(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const v of this.ds.vars) if (v.label) out[v.name] = v.label;
    return out;
  }

  /** 載入專案檔的內容（結果維持儲存時的樣子，不重算） */
  loadProject(p: { ds: Dataset; filter: FilterState; blocks: Block[]; settings: Settings; split?: string[]; splitMode?: SplitMode; weight?: string | null }, fileName: string) {
    this.ds = p.ds;
    this.filter = p.filter;
    this.split = (p.split ?? []).filter((id) => p.ds.vars.some((v) => v.id === id));
    this.splitMode = this.split.length && p.splitMode === 'compare' ? 'compare' : 'separate';
    this.weight = p.ds.vars.some((v) => v.id === p.weight && v.type === 'numeric') ? p.weight! : null;
    this.blocks = p.blocks.map((b) => (b.kind === 'analysis' ? { ...b, status: b.result ? ('idle' as const) : ('stale' as const) } : b));
    this.settings = { ...DEFAULT_SETTINGS, ...p.settings };
    this.undoStack = [];
    this.redoStack = [];
    this.activeBlock = null;
    this.fileName = fileName;
    this.resetSent();
    this.recompute();
    this.dirty = false;
    this.emit();
    this.rerunStale();
  }

  /** 切換介面語言後：已存下來的錯誤訊息與「尚未指定變數」的提示改用新的語言 */
  relocalize() {
    this.blocks = this.blocks.map((b) => {
      if (b.kind !== 'analysis') return b;
      if (b.error) return { ...b, error: friendlyError(b.error.original) };
      const def = ANALYSIS_BY_ID[b.defId];
      if (b.status === 'incomplete' && b.message && def) {
        const built = build(def, b.options);
        if (built.kind === 'incomplete') return { ...b, message: built.message };
      }
      return b;
    });
    this.emit();
  }

  markSaved(fileName?: string) {
    if (fileName) this.fileName = fileName;
    this.dirty = false;
    this.emit();
  }
}

/** 分割檔案時個別組別的錯誤（R 的原始訊息）轉成中文說明 */
function localizeGroupErrors(items: RItem[]) {
  for (const it of items) {
    if (it.type === 'group') localizeGroupErrors(it.items);
    else if (it.type === 'text' && it.name === 'pu_error') {
      const fe = friendlyError(it.content);
      it.name = 'pu_error_zh';
      it.content = tx('The analysis could not be completed for this group: {0}. {1}', fe.message, fe.hint ?? '');
    } else if (it.type === 'text' && it.name === 'pu_note') {
      // 分析中某一張表無法產生的說明（其餘結果照常列出）
      const fe = friendlyError(it.content);
      it.name = 'pu_error_zh';
      it.content = tx('{0}. {1}', fe.message, fe.hint ?? '');
    }
  }
}

function dataOpError(e: string): string {
  if (/PU_WIDEDUP/.test(e)) return tx('The index variable has duplicate values within the same combination of identifier variables, so the target column cannot be determined. Make sure each combination of identifier and index variables is unique.');
  if (/PU_WIDENAINDEX/.test(e)) return tx('The index variable has missing values; fill them in or filter out those cases first');
  if (/PU_WIDEMANY/.test(e)) return tx('The index variable has more than 100 distinct values, which would create too many variables');
  if (/PU_RESHAPEFEW/.test(e)) return tx('Select at least 2 variables to stack');
  if (/PU_RESHAPEUNEQ/.test(e)) return tx('Every target variable must stack the same number of variables');
  if (/PU_TRANSBIG/.test(e)) return tx('Transpose handles at most 1,000 cases (each case becomes a variable)');
  const fe = friendlyError(e);
  return fe.message === tx('The analysis could not be completed') ? tx('Could not complete: {0}', e) : fe.message;
}

export const store = new Store();
subscribeLang(() => store.relocalize());
