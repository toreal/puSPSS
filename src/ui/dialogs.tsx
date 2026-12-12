// 匯入預覽、計算變數、重新編碼、反向計分、篩選、排序等對話框。
import { useMemo, useState } from 'react';
import { ExprError, FUNCTIONS, compile } from '../data/expr';
import {
  buildDataset,
  decodeText,
  detectDelimiter,
  detectEncoding,
  parseDelimited,
  parseMissingCodes,
  type ColumnOverride,
  type Encoding,
} from '../data/io';
import { inferColumn, type Dataset, type Measure, type RecodeRule, type VarType, type Variable } from '../data/model';
import { useStore } from './hooks';
import { MeasureBadge, Modal } from './Modal';
import { tx } from '../i18n';

// ---- 匯入預覽 -------------------------------------------------------------

export interface ImportSource {
  fileName: string;
  kind: 'text' | 'excel';
  bytes?: Uint8Array;
  sheets?: string[];
  sheetRows?: (name: string) => (string | number | null)[][];
}

export function ImportDialog(props: { source: ImportSource; onClose: () => void; onImport: (ds: Dataset, warnings: string[]) => void }) {
  const { source } = props;
  const [encoding, setEncoding] = useState<Encoding>(() => (source.bytes ? detectEncoding(source.bytes) : 'utf-8'));
  const text = useMemo(() => (source.kind === 'text' && source.bytes ? decodeText(source.bytes, encoding) : ''), [source, encoding]);
  const [delimiter, setDelimiter] = useState<string>(() => (source.kind === 'text' ? detectDelimiter(text) : ','));
  const [sheet, setSheet] = useState(source.sheets?.[0] ?? '');
  const [header, setHeader] = useState(true);
  const [missing, setMissing] = useState('');
  const [overrides, setOverrides] = useState<Record<number, ColumnOverride>>({});

  const rows = useMemo(() => {
    if (source.kind === 'excel') return source.sheetRows?.(sheet) ?? [];
    return parseDelimited(text, delimiter);
  }, [source, text, delimiter, sheet]);

  const ncol = Math.min(200, rows.reduce((m, r) => Math.max(m, r.length), 0));
  const body = header ? rows.slice(1) : rows;
  const inferred = useMemo(() => Array.from({ length: ncol }, (_, j) => inferColumn(body.slice(0, 2000).map((r) => r[j] ?? null))), [body, ncol]);
  const preview = body.slice(0, 20);

  const doImport = () => {
    const res = buildDataset(rows, header, overrides, parseMissingCodes(missing));
    props.onImport(res.ds, res.warnings);
  };

  return (
    <Modal
      title={tx('Import Data: {0}', source.fileName)}
      wide
      onClose={props.onClose}
      footer={
        <>
          <span className="hint grow">
            {tx('Total:')} {body.length.toLocaleString()} {tx('rows, ')}{ncol} {tx('columns')}{body.length > 50000 || ncol >= 200 ? tx(' (anything beyond 50,000 rows or 200 variables will not be imported)') : ''}
          </span>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={doImport} disabled={ncol === 0}>
            {tx('Import')}
          </button>
        </>
      }
    >
      <div className="form-row">
        {source.kind === 'text' && (
          <>
            <label>
              {tx('Encoding')}
              <select value={encoding} onChange={(e) => setEncoding(e.target.value as Encoding)}>
                <option value="utf-8">UTF-8</option>
                <option value="big5">{tx('Big5 (Traditional Chinese)')}</option>
                <option value="utf-16le">UTF-16</option>
              </select>
            </label>
            <label>
              {tx('Delimiter')}
              <select value={delimiter} onChange={(e) => setDelimiter(e.target.value)}>
                <option value=",">{tx('Comma ,')}</option>
                <option value={'\t'}>Tab</option>
                <option value=";">{tx('Semicolon ;')}</option>
                <option value=" ">{tx('Space')}</option>
              </select>
            </label>
          </>
        )}
        {source.kind === 'excel' && (source.sheets?.length ?? 0) > 1 && (
          <label>
            {tx('Sheet')}
            <select value={sheet} onChange={(e) => setSheet(e.target.value)}>
              {source.sheets!.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
          {tx('First row contains variable names')}
        </label>
        <label>
          {tx('Codes treated as missing values')}
          <input type="text" value={missing} placeholder={tx('e.g. 99, -1 (optional)')} onChange={(e) => setMissing(e.target.value)} />
        </label>
      </div>
      <p className="hint">{tx('Preview of the first 20 rows. Blank cells are treated as missing values. You can adjust the type and measurement level of each column, and change them later in Variable View.')}</p>
      <div className="preview-wrap">
        <table className="preview">
          <thead>
            <tr>
              {Array.from({ length: ncol }, (_, j) => {
                const type = overrides[j]?.type ?? inferred[j].type;
                const measure = overrides[j]?.measure ?? (type === inferred[j].type ? inferred[j].measure : type === 'numeric' ? 'continuous' : 'nominal');
                return (
                  <th key={j}>
                    <div className="pname">{header ? String(rows[0]?.[j] ?? `V${j + 1}`) : `V${j + 1}`}</div>
                    <select aria-label={tx('Column {0} type', j + 1)} value={type} onChange={(e) => setOverrides({ ...overrides, [j]: { type: e.target.value as VarType } })}>
                      <option value="numeric">{tx('Numeric')}</option>
                      <option value="text">{tx('Text')}</option>
                      <option value="date">{tx('Date')}</option>
                    </select>
                    <select aria-label={tx('Column {0} measurement level', j + 1)} value={measure} onChange={(e) => setOverrides({ ...overrides, [j]: { ...overrides[j], type, measure: e.target.value as Measure } })}>
                      <option value="nominal">{tx('nominal')}</option>
                      <option value="ordinal">{tx('ordinal')}</option>
                      {type === 'numeric' && <option value="continuous">{tx('continuous')}</option>}
                    </select>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {preview.map((r, i) => (
              <tr key={i}>
                {Array.from({ length: ncol }, (_, j) => (
                  <td key={j}>{r[j] === null || r[j] === undefined ? '' : String(r[j])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ---- 變數挑選小工具 --------------------------------------------------------

function VarPicker(props: { onPick: (name: string) => void; filter?: (v: Variable) => boolean }) {
  const store = useStore();
  return (
    <ul className="varlist compact" aria-label={tx('Variable list (click to insert)')}>
      {store.ds.vars.filter(props.filter ?? (() => true)).map((v) => (
        <li key={v.id}>
          <button onClick={() => props.onPick(v.name)} title={v.label || v.name}>
            <MeasureBadge measure={v.measure} />
            <span className="vn">{v.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function checkExpr(expr: string, names: string[]): string | null {
  if (!expr.trim()) return null;
  try {
    compile(expr, names);
    return null;
  } catch (e) {
    return e instanceof ExprError ? e.message : String(e);
  }
}

// ---- 計算變數 -------------------------------------------------------------

export function ComputeDialog(props: { editId?: string; onClose: () => void }) {
  const store = useStore();
  const editing = props.editId ? store.variable(props.editId) : undefined;
  const [name, setName] = useState(editing?.name ?? '');
  const [expr, setExpr] = useState(editing?.transform?.kind === 'compute' ? editing.transform.expr : '');
  const [label, setLabel] = useState(editing?.label ?? '');
  const [error, setError] = useState<string | null>(null);
  const names = store.ds.vars.filter((v) => v.id !== props.editId).map((v) => v.name);
  const live = checkExpr(expr, names);
  const insert = (s: string) => setExpr((e) => (e && !/[\s(,]$/.test(e) ? e + ' ' : e) + s);
  const save = () => {
    const err = store.setTransformVariable(props.editId ?? null, name, { kind: 'compute', expr }, { label });
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title={editing ? tx('Edit Computed Variable: {0}', editing.name) : tx('Compute Variable')}
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={save} disabled={!name.trim() || !expr.trim() || !!live}>
            {tx('OK')}
          </button>
        </>
      }
    >
      <div className="two-col">
        <div>
          <div className="field-label">{tx('Variables (click to insert)')}</div>
          <VarPicker onPick={insert} filter={(v) => v.id !== props.editId} />
        </div>
        <div>
          <label className="field">
            {tx('New variable name')}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('e.g. total_score')} />
          </label>
          <label className="field">
            {tx('Label (optional)')}
            <input value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label className="field">
            {tx('Expression')}
            <textarea rows={4} value={expr} onChange={(e) => setExpr(e.target.value)} placeholder={tx('e.g. MEAN(q1, q2, q3) or (midterm_exam + final_exam) / 2')} spellCheck={false} />
          </label>
          {live && <div className="field-error" role="alert">{live}</div>}
          {error && <div className="field-error" role="alert">{error}</div>}
          <div className="fn-list">
            {['+', '-', '*', '/', '^', '(', ')', '>', '<', '>=', '<=', '=', '!=', 'AND', 'OR', 'NOT'].map((o) => (
              <button key={o} onClick={() => insert(o)}>
                {o}
              </button>
            ))}
          </div>
          <div className="fn-list">
            {Object.entries(FUNCTIONS).map(([fn, def]) => (
              <button key={fn} title={tx(def[3])} onClick={() => insert(`${fn}(`)}>
                {fn}
              </button>
            ))}
          </div>
          <p className="hint">{tx('The expression is stored as a rule: it is recomputed automatically when the source data change, and you can edit it later from the “Transform” menu. MEAN and SUM ignore missing values; other operations return a missing value when any input is missing.')}</p>
        </div>
      </div>
    </Modal>
  );
}

// ---- 重新編碼 -------------------------------------------------------------

interface RuleRow {
  from: 'value' | 'range' | 'missing' | 'else';
  value: string;
  lo: string;
  hi: string;
  toKind: 'value' | 'copy' | 'missing';
  to: string;
}

function toRule(r: RuleRow, numericSource: boolean): RecodeRule | string {
  const parseTo = (): number | string => (r.to.trim() !== '' && Number.isFinite(Number(r.to)) ? Number(r.to) : r.to.trim());
  if (r.toKind === 'value' && r.to.trim() === '') return tx('Enter a new value');
  const to = r.toKind === 'value' ? parseTo() : r.toKind === 'copy' ? 'copy' : null;
  switch (r.from) {
    case 'value': {
      if (r.value.trim() === '') return tx('Enter an old value');
      const value = numericSource && Number.isFinite(Number(r.value)) ? Number(r.value) : r.value.trim();
      return { from: { kind: 'value', value }, to, toKind: r.toKind };
    }
    case 'range': {
      const lo = r.lo.trim() === '' ? null : Number(r.lo);
      const hi = r.hi.trim() === '' ? null : Number(r.hi);
      if ((lo !== null && !Number.isFinite(lo)) || (hi !== null && !Number.isFinite(hi))) return tx('The range limits must be numbers');
      if (lo === null && hi === null) return tx('Enter at least one limit for the range');
      return { from: { kind: 'range', lo, hi }, to, toKind: r.toKind };
    }
    case 'missing':
      return { from: { kind: 'missing' }, to, toKind: r.toKind };
    default:
      return { from: { kind: 'else' }, to, toKind: r.toKind };
  }
}

function fromRule(r: RecodeRule): RuleRow {
  return {
    from: r.from.kind,
    value: r.from.kind === 'value' ? String(r.from.value) : '',
    lo: r.from.kind === 'range' && r.from.lo !== null ? String(r.from.lo) : '',
    hi: r.from.kind === 'range' && r.from.hi !== null ? String(r.from.hi) : '',
    toKind: r.toKind,
    to: r.toKind === 'value' ? String(r.to) : '',
  };
}

export function RecodeDialog(props: { editId?: string; onClose: () => void }) {
  const store = useStore();
  const editing = props.editId ? store.variable(props.editId) : undefined;
  const editT = editing?.transform?.kind === 'recode' ? editing.transform : undefined;
  const [sourceId, setSourceId] = useState(editT?.source ?? store.ds.vars.find((v) => !v.transform || v.id !== props.editId)?.id ?? '');
  const [mode, setMode] = useState<'new' | 'same'>('new');
  const [name, setName] = useState(editing?.name ?? '');
  const [rows, setRows] = useState<RuleRow[]>(editT ? editT.rules.map(fromRule) : [{ from: 'value', value: '', lo: '', hi: '', toKind: 'value', to: '' }]);
  const [error, setError] = useState<string | null>(null);
  const source = store.variable(sourceId);
  const upd = (i: number, patch: Partial<RuleRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = () => {
    if (!source) return setError(tx('Select a source variable'));
    const rules: RecodeRule[] = [];
    for (const [i, r] of rows.entries()) {
      const rule = toRule(r, source.type === 'numeric');
      if (typeof rule === 'string') return setError(tx('Rule {0}: {1}', i + 1, rule));
      rules.push(rule);
    }
    const err =
      mode === 'same' && !editing
        ? store.recodeInPlace(source.id, rules)
        : store.setTransformVariable(props.editId ?? null, name || tx('{0}_recoded', source.name), { kind: 'recode', source: source.id, rules });
    if (err) setError(err);
    else props.onClose();
  };

  return (
    <Modal
      title={editing ? tx('Edit Recode: {0}', editing.name) : tx('Recode')}
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={save}>
            {tx('OK')}
          </button>
        </>
      }
    >
      <div className="form-row">
        <label>
          {tx('source variables')}
          <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            {store.ds.vars.filter((v) => v.id !== props.editId).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        {!editing && (
          <label>
            {tx('Output')}
            <select value={mode} onChange={(e) => setMode(e.target.value as 'new' | 'same')}>
              <option value="new">{tx('Recode into a new variable (keeps the rule)')}</option>
              <option value="same">{tx('Overwrite the original variable')}</option>
            </select>
          </label>
        )}
        {(mode === 'new' || editing) && (
          <label>
            {tx('New variable name')}
            <input value={name} placeholder={source ? tx('{0}_recoded', source.name) : ''} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
      </div>
      <table className="mini-table rules">
        <thead>
          <tr>
            <th style={{ width: 130 }}>{tx('Old value condition')}</th>
            <th>{tx('Old value')}</th>
            <th style={{ width: 30 }} />
            <th style={{ width: 130 }}>{tx('New value')}</th>
            <th style={{ width: 120 }} />
            <th style={{ width: 36 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>
                <select aria-label={tx('Rule {0} condition', i + 1)} value={r.from} onChange={(e) => upd(i, { from: e.target.value as RuleRow['from'] })}>
                  <option value="value">{tx('Single value')}</option>
                  <option value="range" disabled={source?.type !== 'numeric'}>
                    {tx('Value range')}
                  </option>
                  <option value="missing">{tx('Missing values')}</option>
                  <option value="else">{tx('All other values')}</option>
                </select>
              </td>
              <td>
                {r.from === 'value' && <input aria-label={tx('Rule {0} old value', i + 1)} value={r.value} onChange={(e) => upd(i, { value: e.target.value })} />}
                {r.from === 'range' && (
                  <span className="range">
                    <input aria-label={tx('Rule {0} lower limit', i + 1)} value={r.lo} placeholder={tx('Lowest')} onChange={(e) => upd(i, { lo: e.target.value })} />
                    <span>{tx('through')}</span>
                    <input aria-label={tx('Rule {0} upper limit', i + 1)} value={r.hi} placeholder={tx('Highest')} onChange={(e) => upd(i, { hi: e.target.value })} />
                  </span>
                )}
              </td>
              <td className="arrow-cell">→</td>
              <td>
                <select aria-label={tx('Rule {0} new value type', i + 1)} value={r.toKind} onChange={(e) => upd(i, { toKind: e.target.value as RuleRow['toKind'] })}>
                  <option value="value">{tx('Specific value')}</option>
                  <option value="copy">{tx('Keep old value')}</option>
                  <option value="missing">{tx('Missing values')}</option>
                </select>
              </td>
              <td>{r.toKind === 'value' && <input aria-label={tx('Rule {0} new value', i + 1)} value={r.to} onChange={(e) => upd(i, { to: e.target.value })} />}</td>
              <td>
                <button className="icon-btn" aria-label={tx('Delete rule {0}', i + 1)} onClick={() => setRows(rows.filter((_, j) => j !== i))} disabled={rows.length === 1}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => setRows([...rows, { from: 'value', value: '', lo: '', hi: '', toKind: 'value', to: '' }])}>{tx('+ Add rule')}</button>
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">{tx('Rules are matched from top to bottom, with “All other values” matched last. Values that match no rule keep their old value. Ranges include both ends; leave a limit blank for no limit.')}</p>
    </Modal>
  );
}

// ---- 反向計分 -------------------------------------------------------------

export function ReverseDialog(props: { onClose: () => void }) {
  const store = useStore();
  const candidates = store.ds.vars.filter((v) => v.type === 'numeric');
  const [picked, setPicked] = useState<string[]>([]);
  const [min, setMin] = useState('1');
  const [max, setMax] = useState('5');
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const lo = Number(min), hi = Number(max);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) return setError(tx('The scale minimum must be less than the maximum'));
    if (!picked.length) return setError(tx('Select at least one item'));
    for (const id of picked) {
      const v = store.variable(id)!;
      const err = store.setTransformVariable(null, `${v.name}_R`, { kind: 'reverse', source: id, min: lo, max: hi }, {
        label: v.label ? tx('{0} (reversed)', v.label) : tx('{0} (reversed)', v.name),
        measure: v.measure,
        valueLabels: v.valueLabels.map((l) => ({ value: typeof l.value === 'number' ? lo + hi - l.value : l.value, label: l.label })),
      });
      if (err) return setError(tx('{0}: {1}', v.name, err));
    }
    props.onClose();
  };
  return (
    <Modal
      title={tx('Reverse Scoring')}
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={save}>
            {tx('Create reversed variables')}
          </button>
        </>
      }
    >
      <p className="hint">{tx('For each selected item, creates a new variable with “_R” added to its name, whose value is “minimum + maximum − old value”. For example, on a 1–5 scale a score of 5 becomes 1.')}</p>
      <div className="form-row">
        <label>
          {tx('Scale minimum')}
          <input type="number" value={min} onChange={(e) => setMin(e.target.value)} />
        </label>
        <label>
          {tx('Scale maximum')}
          <input type="number" value={max} onChange={(e) => setMax(e.target.value)} />
        </label>
      </div>
      <div className="field-label">{tx('Items to reverse')}</div>
      <ul className="varlist check-list">
        {candidates.map((v) => (
          <li key={v.id}>
            <label className="check">
              <input type="checkbox" checked={picked.includes(v.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, v.id] : picked.filter((x) => x !== v.id))} />
              <MeasureBadge measure={v.measure} />
              <span className="vn">{v.name}</span>
              {v.label && <span className="vl">{v.label}</span>}
            </label>
          </li>
        ))}
      </ul>
      {error && <div className="field-error" role="alert">{error}</div>}
    </Modal>
  );
}

// ---- 篩選觀察值 -----------------------------------------------------------

export function FilterDialog(props: { onClose: () => void }) {
  const store = useStore();
  const [expr, setExpr] = useState(store.filter.expr);
  const [enabled, setEnabled] = useState(store.filter.enabled || !store.filter.expr);
  const [error, setError] = useState<string | null>(null);
  const live = checkExpr(expr, store.ds.vars.map((v) => v.name));
  const insert = (s: string) => setExpr((e) => (e && !/[\s(,]$/.test(e) ? e + ' ' : e) + s);
  const save = () => {
    const err = store.setFilter({ expr, enabled: enabled && !!expr.trim() });
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title={tx('Select Cases')}
      wide
      onClose={props.onClose}
      footer={
        <>
          <button
            onClick={() => {
              store.setFilter({ expr, enabled: false });
              props.onClose();
            }}
            disabled={!store.filter.enabled}
          >
            {tx('Turn off filter (use all cases)')}
          </button>
          <span className="grow" />
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={save} disabled={!!live}>
            {tx('OK')}
          </button>
        </>
      }
    >
      <div className="two-col">
        <div>
          <div className="field-label">{tx('Variables (click to insert)')}</div>
          <VarPicker onPick={insert} />
        </div>
        <div>
          <label className="field">
            {tx('Include only cases that satisfy this condition')}
            <textarea rows={3} value={expr} onChange={(e) => setExpr(e.target.value)} placeholder={tx('e.g. gender = 1 AND midterm_exam >= 60')} spellCheck={false} />
          </label>
          {live && <div className="field-error" role="alert">{live}</div>}
          {error && <div className="field-error" role="alert">{error}</div>}
          <div className="fn-list">
            {['=', '!=', '>', '<', '>=', '<=', 'AND', 'OR', 'NOT', '(', ')'].map((o) => (
              <button key={o} onClick={() => insert(o)}>
                {o}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            {tx('Apply filter')}
          </label>
          <p className="hint">{tx('Unselected cases stay in the data (their row numbers are struck through) but are excluded from all analyses. Put text in quotes when comparing, e.g. region = "North". A case is not selected when a variable in the condition is missing.')}</p>
        </div>
      </div>
    </Modal>
  );
}

// ---- 排序 -----------------------------------------------------------------

export function SortDialog(props: { onClose: () => void }) {
  const store = useStore();
  const [keys, setKeys] = useState<{ id: string; desc: boolean }[]>([{ id: store.ds.vars[0]?.id ?? '', desc: false }]);
  return (
    <Modal
      title={tx('Sort Cases')}
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button
            className="primary"
            onClick={() => {
              store.sortBy(keys.filter((k) => k.id));
              props.onClose();
            }}
          >
            {tx('Sort')}
          </button>
        </>
      }
    >
      <p className="hint">{tx('Sort by the variables below in order; the next variable is compared only when the previous one is tied. Missing values are placed last.')}</p>
      {keys.map((k, i) => (
        <div className="form-row" key={i}>
          <label>
            {i === 0 ? tx('Sort by') : tx('Then by')}
            <select value={k.id} onChange={(e) => setKeys(keys.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))}>
              {store.ds.vars.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tx('Order')}
            <select value={k.desc ? 'desc' : 'asc'} onChange={(e) => setKeys(keys.map((x, j) => (j === i ? { ...x, desc: e.target.value === 'desc' } : x)))}>
              <option value="asc">{tx('Ascending (smallest to largest)')}</option>
              <option value="desc">{tx('Descending (largest to smallest)')}</option>
            </select>
          </label>
          {keys.length > 1 && (
            <button className="icon-btn" aria-label={tx('Remove this sort key')} onClick={() => setKeys(keys.filter((_, j) => j !== i))}>
              ✕
            </button>
          )}
        </div>
      ))}
      <button onClick={() => setKeys([...keys, { id: store.ds.vars[0]?.id ?? '', desc: false }])}>{tx('+ Add sort key')}</button>
    </Modal>
  );
}
