// 變數檢視：每一列是一個變數，可編輯名稱、類型、測量尺度、標籤、值標籤、遺漏值與小數位數。
import { useEffect, useRef, useState } from 'react';
import type { Measure, ValueLabel, VarType, Variable } from '../data/model';
import { describeTransform } from '../data/transforms';
import { parseMissingCodes } from '../data/io';
import { useStore } from './hooks';
import { Modal } from './Modal';

function TextCell(props: { value: string; onCommit: (v: string) => string | null | void; label: string; placeholder?: string }) {
  const [text, setText] = useState(props.value);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setText(props.value), [props.value]);
  const commit = () => {
    if (text === props.value) return setErr(null);
    const e = props.onCommit(text);
    if (e) {
      setErr(e);
      setText(props.value);
    } else setErr(null);
  };
  return (
    <>
      <input
        aria-label={props.label}
        aria-invalid={!!err}
        value={text}
        placeholder={props.placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setText(props.value);
            setErr(null);
          }
        }}
      />
      {err && <div className="field-error" role="alert">{err}</div>}
    </>
  );
}

function ValueLabelsDialog({ variable, onClose }: { variable: Variable; onClose: () => void }) {
  const store = useStore();
  const [rows, setRows] = useState<{ value: string; label: string }[]>(() => {
    const existing = variable.valueLabels.map((l) => ({ value: String(l.value), label: l.label }));
    // 把資料中出現但尚未有標籤的值也列出來，方便填寫
    const seen = new Set(existing.map((r) => r.value));
    const distinct = new Set<string>();
    for (const x of store.ds.cols[variable.id]) {
      if (x === null) continue;
      distinct.add(String(x));
      if (distinct.size > 30) break;
    }
    const extra = distinct.size <= 30 ? [...distinct].filter((v) => !seen.has(v)).sort((a, b) => (variable.type === 'numeric' ? Number(a) - Number(b) : a.localeCompare(b))) : [];
    return [...existing, ...extra.map((v) => ({ value: v, label: '' }))];
  });
  const save = () => {
    const out: ValueLabel[] = [];
    for (const r of rows) {
      if (!r.value.trim() || !r.label.trim()) continue;
      const value = variable.type === 'numeric' ? Number(r.value) : r.value.trim();
      if (variable.type === 'numeric' && !Number.isFinite(value as number)) continue;
      if (out.some((o) => o.value === value)) continue;
      out.push({ value, label: r.label.trim() });
    }
    store.updateVariable(variable.id, { valueLabels: out });
    onClose();
  };
  return (
    <Modal
      title={`值標籤：${variable.name}`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>取消</button>
          <button className="primary" onClick={save}>
            確定
          </button>
        </>
      }
    >
      <p className="hint">為數值代碼加上文字說明，例如 1 = 男、2 = 女。標籤留白的列不會儲存。</p>
      <table className="mini-table">
        <thead>
          <tr>
            <th style={{ width: 110 }}>值</th>
            <th>標籤</th>
            <th style={{ width: 36 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>
                <input aria-label={`第 ${i + 1} 個值`} value={r.value} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              </td>
              <td>
                <input aria-label={`第 ${i + 1} 個標籤`} value={r.label} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              </td>
              <td>
                <button className="icon-btn" aria-label="刪除這一列" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => setRows([...rows, { value: '', label: '' }])}>＋ 新增一列</button>
    </Modal>
  );
}

export function VariableView(props: { focusId: string | null }) {
  const store = useStore();
  const [labelsFor, setLabelsFor] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  useEffect(() => {
    if (props.focusId) {
      const el = rowRefs.current[props.focusId];
      el?.scrollIntoView({ block: 'center' });
      el?.querySelector('input')?.focus();
    }
  }, [props.focusId]);

  const labelVar = labelsFor ? store.variable(labelsFor) : null;

  return (
    <div className="varview">
      <table className="var-table">
        <thead>
          <tr>
            <th style={{ width: 40 }}>#</th>
            <th style={{ width: 150 }}>名稱</th>
            <th style={{ width: 92 }}>類型</th>
            <th style={{ width: 112 }}>測量尺度</th>
            <th>標籤</th>
            <th style={{ width: 190 }}>值標籤</th>
            <th style={{ width: 130 }}>遺漏值</th>
            <th style={{ width: 74 }}>小數位數</th>
            <th style={{ width: 104 }} />
          </tr>
        </thead>
        <tbody>
          {store.ds.vars.map((v, i) => (
            <tr key={v.id} ref={(el) => void (rowRefs.current[v.id] = el)} className={props.focusId === v.id ? 'hl' : ''}>
              <td className="idx">{i + 1}</td>
              <td>
                <TextCell label={`變數 ${i + 1} 名稱`} value={v.name} onCommit={(name) => store.updateVariable(v.id, { name })} />
                {v.transform && (
                  <div className="rule" title={describeTransform(v.transform, store.ds)}>
                    ƒ {describeTransform(v.transform, store.ds)}
                  </div>
                )}
                {store.transformErrors[v.id] && <div className="field-error">規則無法計算：{store.transformErrors[v.id]}</div>}
              </td>
              <td>
                <select aria-label={`${v.name} 類型`} value={v.type} disabled={!!v.transform} onChange={(e) => store.updateVariable(v.id, { type: e.target.value as VarType })}>
                  <option value="numeric">數值</option>
                  <option value="text">文字</option>
                  <option value="date">日期</option>
                </select>
              </td>
              <td>
                <select
                  aria-label={`${v.name} 測量尺度`}
                  value={v.measure}
                  onChange={(e) => {
                    const err = store.updateVariable(v.id, { measure: e.target.value as Measure });
                    if (err) store.notify(err, 'error');
                  }}
                >
                  <option value="nominal">名義 Nominal</option>
                  <option value="ordinal">次序 Ordinal</option>
                  <option value="continuous" disabled={v.type !== 'numeric'}>
                    連續 Continuous
                  </option>
                </select>
              </td>
              <td>
                <TextCell label={`${v.name} 標籤`} value={v.label} placeholder="變數的說明文字" onCommit={(label) => store.updateVariable(v.id, { label })} />
              </td>
              <td>
                <button className="link-btn" onClick={() => setLabelsFor(v.id)} title="編輯值標籤">
                  {v.valueLabels.length ? v.valueLabels.slice(0, 3).map((l) => `${l.value}=${l.label}`).join('、') + (v.valueLabels.length > 3 ? '…' : '') : '（無）'}
                </button>
              </td>
              <td>
                <TextCell
                  label={`${v.name} 遺漏值`}
                  value={v.missing.join(', ')}
                  placeholder="例如 99, -1"
                  onCommit={(t) => {
                    const codes = parseMissingCodes(t);
                    if (v.type === 'numeric' && codes.some((c) => typeof c !== 'number')) return '數值變數的遺漏值代碼必須是數字';
                    return store.updateVariable(v.id, { missing: codes });
                  }}
                />
              </td>
              <td>
                <input
                  type="number"
                  aria-label={`${v.name} 小數位數`}
                  min={0}
                  max={8}
                  disabled={v.type !== 'numeric'}
                  value={v.decimals}
                  onChange={(e) => store.updateVariable(v.id, { decimals: Math.max(0, Math.min(8, Number(e.target.value) || 0)) })}
                />
              </td>
              <td className="row-actions">
                <button className="icon-btn" aria-label={`${v.name} 上移`} title="上移" disabled={i === 0} onClick={() => store.moveVariable(v.id, -1)}>
                  ↑
                </button>
                <button className="icon-btn" aria-label={`${v.name} 下移`} title="下移" disabled={i === store.ds.vars.length - 1} onClick={() => store.moveVariable(v.id, 1)}>
                  ↓
                </button>
                <button className="icon-btn danger" aria-label={`刪除變數 ${v.name}`} title="刪除變數" onClick={() => store.deleteVariable(v.id)}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="varview-foot">
        <button onClick={() => void store.addVariable()}>＋ 新增變數</button>
        <span className="hint">共 {store.ds.vars.length} 個變數。修改測量尺度會影響變數可以放入哪些分析欄位。</span>
      </div>
      {labelVar && <ValueLabelsDialog variable={labelVar} onClose={() => setLabelsFor(null)} />}
    </div>
  );
}
