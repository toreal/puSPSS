// 分析對話框：完全由宣告式定義 (AnalysisDef) 產生，選項變更後結果即時重算。
import React, { useState } from 'react';
import { ANALYSIS_BY_ID, optionEnabled } from '../analyses/defs';
import type { AnalysisDef, OptionDef, SlotDef } from '../analyses/types';
import type { Variable } from '../data/model';
import type { AnalysisBlock } from '../data/store';
import { useStore } from './hooks';
import { MeasureBadge } from './Modal';

type Pair = { i1: string | null; i2: string | null };

function accepts(slot: SlotDef, v: Variable): boolean {
  if (slot.numericOnly && v.type !== 'numeric') return false;
  return slot.accepts.includes(v.measure);
}

function whyNot(slot: SlotDef, v: Variable): string {
  if (slot.numericOnly && v.type !== 'numeric') return `「${v.name}」不是數值型變數`;
  const names = { nominal: '名義', ordinal: '次序', continuous: '連續' };
  return `「${slot.label}」只接受${slot.accepts.map((m) => names[m]).join('或')}變數，「${v.name}」是${names[v.measure]}變數。可到變數檢視修改測量尺度。`;
}

function OptionControl({ od, block }: { od: OptionDef; block: AnalysisBlock }) {
  const store = useStore();
  const value = block.options.opts[od.name] ?? od.default;
  const disabled = !optionEnabled(od, block.options.opts);
  const set = (v: boolean | string | number | string[]) => store.updateOptions(block.id, (o) => void (o.opts[od.name] = v));
  const id = `${block.id}-${od.name}`;
  switch (od.type) {
    case 'bool':
      return (
        <label className={`opt check${disabled ? ' disabled' : ''}`}>
          <input type="checkbox" checked={value === true} disabled={disabled} onChange={(e) => set(e.target.checked)} />
          <span>{od.label}</span>
        </label>
      );
    case 'choice':
      return (
        <div className={`opt${disabled ? ' disabled' : ''}`}>
          <label htmlFor={id}>{od.label}</label>
          <select id={id} value={String(value)} disabled={disabled} onChange={(e) => set(e.target.value)}>
            {od.choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      );
    case 'multi': {
      const cur = Array.isArray(value) ? value : [];
      return (
        <fieldset className={`opt multi${disabled ? ' disabled' : ''}`} disabled={disabled}>
          <legend>{od.label}</legend>
          {od.choices.map((c) => (
            <label key={c.value} className="check">
              <input type="checkbox" checked={cur.includes(c.value)} onChange={(e) => set(e.target.checked ? [...cur, c.value] : cur.filter((x) => x !== c.value))} />
              <span>{c.label}</span>
            </label>
          ))}
        </fieldset>
      );
    }
    case 'number':
      return (
        <div className={`opt inline${disabled ? ' disabled' : ''}`}>
          <label htmlFor={id}>{od.label}</label>
          <input
            id={id}
            type="number"
            value={Number(value)}
            min={od.min}
            max={od.max}
            step={od.step}
            disabled={disabled}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (e.target.value !== '' && Number.isFinite(n) && (od.min === undefined || n >= od.min) && (od.max === undefined || n <= od.max)) set(n);
            }}
          />
        </div>
      );
    case 'text':
      return (
        <div className={`opt${disabled ? ' disabled' : ''}`}>
          <label htmlFor={id}>{od.label}</label>
          <input id={id} type="text" value={String(value)} placeholder={od.placeholder} disabled={disabled} onChange={(e) => set(e.target.value)} />
        </div>
      );
  }
}

export function AnalysisPanel({ block }: { block: AnalysisBlock }) {
  const store = useStore();
  const def: AnalysisDef = ANALYSIS_BY_ID[block.defId];
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  // 拖放：資料以自訂 MIME 傳遞，內容為 { names, from }；from 是來源欄位名稱（從可用清單拖出時為 null）
  const DND = 'application/x-pustat-vars';
  const startDrag = (e: React.DragEvent, names: string[], from: string | null) => {
    e.dataTransfer.setData(DND, JSON.stringify({ names, from }));
    e.dataTransfer.setData('text/plain', names.join(', '));
    e.dataTransfer.effectAllowed = 'move';
  };
  const readDrag = (e: React.DragEvent): { names: string[]; from: string | null } | null => {
    try {
      const raw = e.dataTransfer.getData(DND);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  const allowDrop = (e: React.DragEvent, key: string) => {
    if (!e.dataTransfer.types.includes(DND)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOver !== key) setDragOver(key);
  };

  const usedIn = (slot: SlotDef): string[] => {
    const val = block.options.slots[slot.name] ?? [];
    if (slot.kind === 'pairs') return (val as Pair[]).flatMap((p) => [p.i1, p.i2]).filter((x): x is string => !!x);
    return val as string[];
  };

  const addTo = (slot: SlotDef, names: string[]) => {
    const ok: string[] = [];
    for (const n of names) {
      const v = store.varByName(n);
      if (!v) continue;
      if (!accepts(slot, v)) {
        setHint(whyNot(slot, v));
        continue;
      }
      ok.push(n);
    }
    if (!ok.length) return;
    setHint(null);
    store.updateOptions(block.id, (o) => {
      if (slot.kind === 'pairs') {
        const pairs = ((o.slots[slot.name] ?? []) as Pair[]).map((p) => ({ ...p }));
        for (const n of ok) {
          const open = pairs.find((p) => p.i1 === null || p.i2 === null);
          if (open) {
            if (open.i1 === null) open.i1 = n;
            else open.i2 = n;
          } else pairs.push({ i1: n, i2: null });
        }
        o.slots[slot.name] = pairs;
        return;
      }
      const cur = (o.slots[slot.name] ?? []) as string[];
      o.slots[slot.name] = slot.multiple ? [...cur, ...ok.filter((n) => !cur.includes(n))] : [ok[0]];
    });
    setPicked([]);
  };

  const removeFrom = (slot: SlotDef, name: string, pairIndex?: number) => {
    store.updateOptions(block.id, (o) => {
      if (slot.kind === 'pairs') {
        o.slots[slot.name] = ((o.slots[slot.name] ?? []) as Pair[]).filter((_, i) => i !== pairIndex);
      } else {
        o.slots[slot.name] = ((o.slots[slot.name] ?? []) as string[]).filter((n) => n !== name);
      }
    });
  };

  const move = (slot: SlotDef, name: string, dir: -1 | 1) => {
    store.updateOptions(block.id, (o) => {
      const cur = ((o.slots[slot.name] ?? []) as string[]).slice();
      const i = cur.indexOf(name);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= cur.length) return;
      [cur[i], cur[j]] = [cur[j], cur[i]];
      o.slots[slot.name] = cur;
    });
  };

  const firstSlotFor = (v: Variable) => def.slots.find((s) => accepts(s, v) && (s.multiple || usedIn(s).length === 0)) ?? def.slots.find((s) => accepts(s, v));

  const q = search.trim().toLowerCase();
  const list = store.ds.vars.filter((v) => !q || v.name.toLowerCase().includes(q) || v.label.toLowerCase().includes(q));

  const groups: string[] = [];
  for (const od of def.options) if (!groups.includes(od.group)) groups.push(od.group);

  return (
    <section className="apanel" aria-label={`${def.title} 設定`}>
      <header className="apanel-head">
        <div>
          <h2>{def.title}</h2>
          <div className="en">{def.titleEn}{def.rName ? ` · ${def.rName}` : def.fn ? ` · jmv::${def.fn}` : ''}</div>
        </div>
        <button className="primary" onClick={() => store.setActive(null)} title="關閉設定面板，回到資料（結果會保留）">
          完成
        </button>
      </header>
      <div className="apanel-body">
        <div className="apanel-vars">
          <div className="avail">
            <input type="search" placeholder="搜尋變數…" aria-label="搜尋變數" value={search} onChange={(e) => setSearch(e.target.value)} />
            <ul
              className={`varlist${dragOver === '' ? ' drop' : ''}`}
              role="listbox"
              aria-label="可用變數"
              aria-multiselectable="true"
              onDragOver={(e) => allowDrop(e, '')}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(null);
                const d = readDrag(e);
                const src = d?.from ? def.slots.find((x) => x.name === d.from) : undefined;
                if (d && src) for (const n of d.names) removeFrom(src, n);
              }}
            >
              {list.map((v) => {
                const usable = def.slots.some((s) => accepts(s, v));
                const sel = picked.includes(v.name);
                return (
                  <li
                    key={v.id}
                    role="option"
                    aria-selected={sel}
                    tabIndex={0}
                    draggable={usable}
                    onDragStart={(e) => startDrag(e, sel && picked.length > 1 ? picked : [v.name], null)}
                    className={`${sel ? 'sel' : ''}${usable ? '' : ' unusable'}`}
                    title={`${v.label || v.name}${usable ? '（按兩下或拖曳加入）' : '（測量尺度不符合這項分析的任何欄位）'}`}
                    onClick={(e) => setPicked(e.metaKey || e.ctrlKey ? (sel ? picked.filter((n) => n !== v.name) : [...picked, v.name]) : [v.name])}
                    onDoubleClick={() => {
                      const s = firstSlotFor(v);
                      if (s) addTo(s, [v.name]);
                      else setHint(`「${v.name}」的測量尺度不符合這項分析的任何欄位。`);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const s = firstSlotFor(v);
                        if (s) addTo(s, [v.name]);
                      } else if (e.key === ' ') {
                        e.preventDefault();
                        setPicked(sel ? picked.filter((n) => n !== v.name) : [...picked, v.name]);
                      }
                    }}
                  >
                    <MeasureBadge measure={v.measure} />
                    <span className="vn">{v.name}</span>
                    {v.label && <span className="vl">{v.label}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="slots">
            {def.slots.map((slot) => {
              const val = block.options.slots[slot.name] ?? [];
              const canAdd = picked.length > 0;
              return (
                <div className="slot" key={slot.name}>
                  <div className="slot-head">
                    <button className="arrow" disabled={!canAdd} onClick={() => addTo(slot, picked)} aria-label={`把選取的變數加入「${slot.label}」`} title="加入選取的變數">
                      ➜
                    </button>
                    <span className="slot-label">
                      {slot.label}
                      {slot.optional && <span className="optional">（可不填）</span>}
                    </span>
                    <span className="slot-accepts">
                      {slot.accepts.map((m) => (
                        <MeasureBadge key={m} measure={m} />
                      ))}
                    </span>
                  </div>
                  {slot.hint && <div className="hint">{slot.hint}</div>}
                  <ul
                    className={`slot-box${slot.multiple ? ' multi' : ''}${dragOver === slot.name ? ' drop' : ''}`}
                    aria-label={slot.label}
                    onDragOver={(e) => allowDrop(e, slot.name)}
                    onDragLeave={() => setDragOver(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(null);
                      const d = readDrag(e);
                      if (!d || d.from === slot.name) return;
                      const okNames = d.names.filter((n) => {
                        const v = store.varByName(n);
                        return v && accepts(slot, v);
                      });
                      addTo(slot, d.names);
                      const src = d.from ? def.slots.find((x) => x.name === d.from) : undefined;
                      if (src && src.kind !== 'pairs') for (const n of okNames) removeFrom(src, n);
                    }}
                  >
                    {slot.kind === 'pairs'
                      ? (val as Pair[]).map((p, i) => (
                          <li key={i}>
                            <span className="vn">
                              {p.i1 ?? '？'} <span className="dash">—</span> {p.i2 ?? '？'}
                            </span>
                            <button className="icon-btn" aria-label="移除這一對" onClick={() => removeFrom(slot, '', i)}>
                              ✕
                            </button>
                          </li>
                        ))
                      : (val as string[]).map((n, i) => {
                          const v = store.varByName(n);
                          return (
                            <li key={n} draggable onDragStart={(e) => startDrag(e, [n], slot.name)}>
                              {v && <MeasureBadge measure={v.measure} />}
                              <span className="vn">{n}</span>
                              {slot.multiple && (val as string[]).length > 1 && (
                                <>
                                  <button className="icon-btn" aria-label={`${n} 上移`} disabled={i === 0} onClick={() => move(slot, n, -1)}>
                                    ↑
                                  </button>
                                  <button className="icon-btn" aria-label={`${n} 下移`} disabled={i === (val as string[]).length - 1} onClick={() => move(slot, n, 1)}>
                                    ↓
                                  </button>
                                </>
                              )}
                              <button className="icon-btn" aria-label={`移除 ${n}`} onClick={() => removeFrom(slot, n)}>
                                ✕
                              </button>
                            </li>
                          );
                        })}
                    {(val as unknown[]).length === 0 && <li className="empty">{slot.kind === 'pairs' ? '依序選兩個變數組成一對' : '把左側變數拖曳到這裡，或選取後按 ➜、直接按兩下'}</li>}
                  </ul>
                </div>
              );
            })}
            {hint && (
              <div className="slot-hint" role="alert">
                {hint}
              </div>
            )}
          </div>
        </div>
        {groups.length > 0 && (
          <div className="apanel-opts">
            {groups.map((g) => (
              <fieldset className="optgroup" key={g}>
                <legend>{g}</legend>
                {def.options
                  .filter((od) => od.group === g)
                  .map((od) => (
                    <OptionControl key={od.name} od={od} block={block} />
                  ))}
              </fieldset>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
