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
      title={`匯入資料：${source.fileName}`}
      wide
      onClose={props.onClose}
      footer={
        <>
          <span className="hint grow">
            共 {body.length.toLocaleString()} 列、{ncol} 欄{body.length > 50000 || ncol >= 200 ? '（超過 50,000 列或 200 個變數的部分不會匯入）' : ''}
          </span>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={doImport} disabled={ncol === 0}>
            匯入
          </button>
        </>
      }
    >
      <div className="form-row">
        {source.kind === 'text' && (
          <>
            <label>
              編碼
              <select value={encoding} onChange={(e) => setEncoding(e.target.value as Encoding)}>
                <option value="utf-8">UTF-8</option>
                <option value="big5">Big5（繁體中文）</option>
                <option value="utf-16le">UTF-16</option>
              </select>
            </label>
            <label>
              分隔符號
              <select value={delimiter} onChange={(e) => setDelimiter(e.target.value)}>
                <option value=",">逗號 ,</option>
                <option value={'\t'}>Tab</option>
                <option value=";">分號 ;</option>
                <option value=" ">空白</option>
              </select>
            </label>
          </>
        )}
        {source.kind === 'excel' && (source.sheets?.length ?? 0) > 1 && (
          <label>
            工作表
            <select value={sheet} onChange={(e) => setSheet(e.target.value)}>
              {source.sheets!.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
          第一列是變數名稱
        </label>
        <label>
          視為遺漏值的代碼
          <input type="text" value={missing} placeholder="例如 99, -1（可留白）" onChange={(e) => setMissing(e.target.value)} />
        </label>
      </div>
      <p className="hint">預覽前 20 列。空白儲存格視為遺漏值；可調整每一欄的類型與測量尺度，匯入後也能在變數檢視修改。</p>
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
                    <select aria-label={`第 ${j + 1} 欄類型`} value={type} onChange={(e) => setOverrides({ ...overrides, [j]: { type: e.target.value as VarType } })}>
                      <option value="numeric">數值</option>
                      <option value="text">文字</option>
                      <option value="date">日期</option>
                    </select>
                    <select aria-label={`第 ${j + 1} 欄測量尺度`} value={measure} onChange={(e) => setOverrides({ ...overrides, [j]: { ...overrides[j], type, measure: e.target.value as Measure } })}>
                      <option value="nominal">名義</option>
                      <option value="ordinal">次序</option>
                      {type === 'numeric' && <option value="continuous">連續</option>}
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
    <ul className="varlist compact" aria-label="變數清單（按一下插入）">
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
      title={editing ? `修改計算變數：${editing.name}` : '計算變數'}
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save} disabled={!name.trim() || !expr.trim() || !!live}>
            確定
          </button>
        </>
      }
    >
      <div className="two-col">
        <div>
          <div className="field-label">變數（按一下插入）</div>
          <VarPicker onPick={insert} filter={(v) => v.id !== props.editId} />
        </div>
        <div>
          <label className="field">
            新變數名稱
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 總分" />
          </label>
          <label className="field">
            標籤（可不填）
            <input value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label className="field">
            算式
            <textarea rows={4} value={expr} onChange={(e) => setExpr(e.target.value)} placeholder="例如 MEAN(q1, q2, q3) 或 (期中考 + 期末考) / 2" spellCheck={false} />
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
              <button key={fn} title={def[3]} onClick={() => insert(`${fn}(`)}>
                {fn}
              </button>
            ))}
          </div>
          <p className="hint">算式以規則形式保存：原始資料變動時自動重算，之後可從「轉換」選單回頭修改。MEAN、SUM 會忽略遺漏值；其他運算遇到遺漏值時結果為遺漏值。</p>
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
  if (r.toKind === 'value' && r.to.trim() === '') return '請填寫新值';
  const to = r.toKind === 'value' ? parseTo() : r.toKind === 'copy' ? 'copy' : null;
  switch (r.from) {
    case 'value': {
      if (r.value.trim() === '') return '請填寫原值';
      const value = numericSource && Number.isFinite(Number(r.value)) ? Number(r.value) : r.value.trim();
      return { from: { kind: 'value', value }, to, toKind: r.toKind };
    }
    case 'range': {
      const lo = r.lo.trim() === '' ? null : Number(r.lo);
      const hi = r.hi.trim() === '' ? null : Number(r.hi);
      if ((lo !== null && !Number.isFinite(lo)) || (hi !== null && !Number.isFinite(hi))) return '範圍的上下限必須是數字';
      if (lo === null && hi === null) return '範圍至少要填一個界限';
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
    if (!source) return setError('請選擇來源變數');
    const rules: RecodeRule[] = [];
    for (const [i, r] of rows.entries()) {
      const rule = toRule(r, source.type === 'numeric');
      if (typeof rule === 'string') return setError(`第 ${i + 1} 條規則：${rule}`);
      rules.push(rule);
    }
    const err =
      mode === 'same' && !editing
        ? store.recodeInPlace(source.id, rules)
        : store.setTransformVariable(props.editId ?? null, name || `${source.name}_編碼`, { kind: 'recode', source: source.id, rules });
    if (err) setError(err);
    else props.onClose();
  };

  return (
    <Modal
      title={editing ? `修改重新編碼：${editing.name}` : '重新編碼'}
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save}>
            確定
          </button>
        </>
      }
    >
      <div className="form-row">
        <label>
          來源變數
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
            輸出
            <select value={mode} onChange={(e) => setMode(e.target.value as 'new' | 'same')}>
              <option value="new">編碼成新變數（保存規則）</option>
              <option value="same">覆蓋原變數</option>
            </select>
          </label>
        )}
        {(mode === 'new' || editing) && (
          <label>
            新變數名稱
            <input value={name} placeholder={source ? `${source.name}_編碼` : ''} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
      </div>
      <table className="mini-table rules">
        <thead>
          <tr>
            <th style={{ width: 130 }}>原值的條件</th>
            <th>原值</th>
            <th style={{ width: 30 }} />
            <th style={{ width: 130 }}>新值</th>
            <th style={{ width: 120 }} />
            <th style={{ width: 36 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>
                <select aria-label={`規則 ${i + 1} 條件`} value={r.from} onChange={(e) => upd(i, { from: e.target.value as RuleRow['from'] })}>
                  <option value="value">單一值</option>
                  <option value="range" disabled={source?.type !== 'numeric'}>
                    數值範圍
                  </option>
                  <option value="missing">遺漏值</option>
                  <option value="else">其他所有值</option>
                </select>
              </td>
              <td>
                {r.from === 'value' && <input aria-label={`規則 ${i + 1} 原值`} value={r.value} onChange={(e) => upd(i, { value: e.target.value })} />}
                {r.from === 'range' && (
                  <span className="range">
                    <input aria-label={`規則 ${i + 1} 下限`} value={r.lo} placeholder="最小" onChange={(e) => upd(i, { lo: e.target.value })} />
                    <span>到</span>
                    <input aria-label={`規則 ${i + 1} 上限`} value={r.hi} placeholder="最大" onChange={(e) => upd(i, { hi: e.target.value })} />
                  </span>
                )}
              </td>
              <td className="arrow-cell">→</td>
              <td>
                <select aria-label={`規則 ${i + 1} 新值類型`} value={r.toKind} onChange={(e) => upd(i, { toKind: e.target.value as RuleRow['toKind'] })}>
                  <option value="value">指定值</option>
                  <option value="copy">保留原值</option>
                  <option value="missing">遺漏值</option>
                </select>
              </td>
              <td>{r.toKind === 'value' && <input aria-label={`規則 ${i + 1} 新值`} value={r.to} onChange={(e) => upd(i, { to: e.target.value })} />}</td>
              <td>
                <button className="icon-btn" aria-label={`刪除規則 ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} disabled={rows.length === 1}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => setRows([...rows, { from: 'value', value: '', lo: '', hi: '', toKind: 'value', to: '' }])}>＋ 新增規則</button>
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">規則由上而下比對，「其他所有值」最後才比對。沒有任何規則符合的值會保留原值。範圍包含兩端，留白表示不設限。</p>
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
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) return setError('量尺下限必須小於上限');
    if (!picked.length) return setError('請至少選擇一個題項');
    for (const id of picked) {
      const v = store.variable(id)!;
      const err = store.setTransformVariable(null, `${v.name}_R`, { kind: 'reverse', source: id, min: lo, max: hi }, {
        label: v.label ? `${v.label}（反向）` : `${v.name}（反向）`,
        measure: v.measure,
        valueLabels: v.valueLabels.map((l) => ({ value: typeof l.value === 'number' ? lo + hi - l.value : l.value, label: l.label })),
      });
      if (err) return setError(`${v.name}：${err}`);
    }
    props.onClose();
  };
  return (
    <Modal
      title="反向計分"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save}>
            產生反向變數
          </button>
        </>
      }
    >
      <p className="hint">為每個選取的題項產生名稱加上「_R」的新變數，數值為「下限 + 上限 − 原值」。例如 1–5 分的量尺，5 分會變成 1 分。</p>
      <div className="form-row">
        <label>
          量尺下限
          <input type="number" value={min} onChange={(e) => setMin(e.target.value)} />
        </label>
        <label>
          量尺上限
          <input type="number" value={max} onChange={(e) => setMax(e.target.value)} />
        </label>
      </div>
      <div className="field-label">要反向的題項</div>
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
      title="篩選觀察值"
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
            取消篩選（使用全部觀察值）
          </button>
          <span className="grow" />
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save} disabled={!!live}>
            確定
          </button>
        </>
      }
    >
      <div className="two-col">
        <div>
          <div className="field-label">變數（按一下插入）</div>
          <VarPicker onPick={insert} />
        </div>
        <div>
          <label className="field">
            只納入符合以下條件的觀察值
            <textarea rows={3} value={expr} onChange={(e) => setExpr(e.target.value)} placeholder={'例如 性別 = 1 AND 期中考 >= 60'} spellCheck={false} />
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
            啟用篩選
          </label>
          <p className="hint">未選取的觀察值會保留在資料中（列號加上刪除線），但不納入任何分析。比較文字時請加引號，例如 地區 = "北部"。條件中的變數為遺漏值時，該觀察值不會被選取。</p>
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
      title="排序觀察值"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button
            className="primary"
            onClick={() => {
              store.sortBy(keys.filter((k) => k.id));
              props.onClose();
            }}
          >
            排序
          </button>
        </>
      }
    >
      <p className="hint">依序以下列變數排序；前一個變數相同時才比較下一個。遺漏值排在最後。</p>
      {keys.map((k, i) => (
        <div className="form-row" key={i}>
          <label>
            {i === 0 ? '排序依據' : '次要依據'}
            <select value={k.id} onChange={(e) => setKeys(keys.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))}>
              {store.ds.vars.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            順序
            <select value={k.desc ? 'desc' : 'asc'} onChange={(e) => setKeys(keys.map((x, j) => (j === i ? { ...x, desc: e.target.value === 'desc' } : x)))}>
              <option value="asc">遞增（小到大）</option>
              <option value="desc">遞減（大到小）</option>
            </select>
          </label>
          {keys.length > 1 && (
            <button className="icon-btn" aria-label="移除這個排序依據" onClick={() => setKeys(keys.filter((_, j) => j !== i))}>
              ✕
            </button>
          )}
        </div>
      ))}
      <button onClick={() => setKeys([...keys, { id: store.ds.vars[0]?.id ?? '', desc: false }])}>＋ 新增排序依據</button>
    </Modal>
  );
}
