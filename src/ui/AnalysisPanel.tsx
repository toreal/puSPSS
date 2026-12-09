// 分析對話框：完全由宣告式定義 (AnalysisDef) 產生，選項變更後結果即時重算。
import React, { useState } from 'react';
import { ANALYSIS_BY_ID, optionEnabled } from '../analyses/defs';
import type { AnalysisDef, OptionDef, SlotDef } from '../analyses/types';
import type { Variable } from '../data/model';
import type { AnalysisBlock } from '../data/store';
import type { RItem } from '../engine/types';
import { svgDataUrl } from '../results/svg';
import { PASTEABLE, spssSyntax } from '../syntax/paste';
import { useStore } from './hooks';
import { MeasureBadge } from './Modal';

type Pair = { i1: string | null; i2: string | null };

/** 預設收合的選項分組 */
const COLLAPSED = new Set(['外觀（圖表編輯器）', '座標軸刻度']);

function firstImage(items: RItem[]): string | null {
  for (const it of items) {
    if (it.type === 'image') return it.svg;
    if (it.type === 'group') {
      const s = firstImage(it.items);
      if (s) return s;
    }
  }
  return null;
}

/** 圖表建立器圖庫的小圖示 */
function GalleryIcon({ type }: { type: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true">
      {type === 'barx' && (
        <g fill="currentColor" stroke="none">
          <rect x="4" y="12" width="6" height="12" />
          <rect x="14" y="5" width="6" height="19" />
          <rect x="24" y="15" width="6" height="9" />
        </g>
      )}
      {type === 'line' && <polyline {...p} points="3,20 11,10 19,15 31,4" />}
      {type === 'area' && <polygon fill="currentColor" opacity="0.55" points="3,24 3,18 11,9 19,14 31,5 31,24" />}
      {type === 'pie' && (
        <g {...p}>
          <circle cx="17" cy="13" r="10" />
          <path d="M17 13 L17 3 M17 13 L26 18" />
        </g>
      )}
      {type === 'scatter' && (
        <g fill="currentColor" stroke="none">
          {[[6, 19], [10, 14], [14, 17], [18, 10], [22, 12], [26, 6], [29, 9]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="1.8" />
          ))}
        </g>
      )}
      {type === 'hist' && (
        <g fill="currentColor" stroke="none">
          <rect x="3" y="18" width="5" height="6" />
          <rect x="9" y="11" width="5" height="13" />
          <rect x="15" y="4" width="5" height="20" />
          <rect x="21" y="9" width="5" height="15" />
          <rect x="27" y="17" width="5" height="7" />
        </g>
      )}
      {type === 'box' && (
        <g {...p}>
          <rect x="11" y="8" width="12" height="11" />
          <path d="M11 13 H23 M17 8 V3 M17 19 V24 M13 3 H21 M13 24 H21" />
        </g>
      )}
    </svg>
  );
}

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

  const dropOn = (slot: SlotDef, e: React.DragEvent) => {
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
  };

  // 圖表建立器：畫布上的放置區（X 軸、Y 軸、分組、面板），可拖曳，也可選取變數後按 ➜
  const isBuilder = def.id === 'chartBuilder';
  const zone = (name: string, cls: string, title: string) => {
    const slot = def.slots.find((x) => x.name === name)!;
    const cur = ((block.options.slots[name] ?? []) as string[])[0];
    const v = cur ? store.varByName(cur) : undefined;
    return (
      <div className={`cz ${cls}${dragOver === name ? ' drop' : ''}`} role="group" aria-label={slot.label} title={slot.hint} onDragOver={(e) => allowDrop(e, name)} onDragLeave={() => setDragOver(null)} onDrop={(e) => dropOn(slot, e)}>
        <span className="cz-title">{title}</span>
        {cur ? (
          <span className="cz-var" draggable onDragStart={(e) => startDrag(e, [cur], name)}>
            {v && <MeasureBadge measure={v.measure} />}
            <span className="vn" title={cur}>{cur}</span>
            <button className="icon-btn" aria-label={`移除 ${cur}`} onClick={() => removeFrom(slot, cur)}>
              ✕
            </button>
          </span>
        ) : (
          <span className="cz-empty">拖曳變數到這裡</span>
        )}
        <button className="arrow" disabled={picked.length === 0} onClick={() => addTo(slot, picked)} aria-label={`把選取的變數加入「${slot.label}」`} title="加入選取的變數">
          ➜
        </button>
      </div>
    );
  };
  const preview = block.result?.ok ? firstImage(block.result.items) : null;
  const typeOpt = def.options.find((od) => od.name === 'type');
  const curType = String(block.options.opts.type ?? 'barx');

  const firstSlotFor = (v: Variable) => def.slots.find((s) => accepts(s, v) && (s.multiple || usedIn(s).length === 0)) ?? def.slots.find((s) => accepts(s, v));

  const q = search.trim().toLowerCase();
  const list = store.ds.vars.filter((v) => !q || v.name.toLowerCase().includes(q) || v.label.toLowerCase().includes(q));

  const groups: string[] = [];
  // 圖表建立器的圖表類型改由畫布上方的圖庫選取
  for (const od of def.options) if (!groups.includes(od.group) && !(def.id === 'chartBuilder' && od.name === 'type')) groups.push(od.group);

  return (
    <section className="apanel" aria-label={`${def.title} 設定`}>
      <header className="apanel-head">
        <div>
          <h2>{def.title}</h2>
          <div className="en">{def.titleEn}{def.rName ? ` · ${def.rName}` : def.fn ? ` · jmv::${def.fn}` : ''}</div>
        </div>
        <div className="apanel-actions">
          {PASTEABLE.has(def.id) && (
            <button
              onClick={() => {
                const r = spssSyntax(def, block.options, { values: (n) => { const v = store.varByName(n); return v ? store.ds.cols[v.id].filter((x) => x !== null && !v.missing.includes(x as never)) : []; } });
                if (!r.syntax) return setHint(r.notes[0] ?? '目前的設定無法產生語法');
                setHint(null);
                store.pasteSyntax([`* ${def.title}.`, ...r.notes.map((n) => `* 注意：${n.replace(/\./g, '．')}.`), r.syntax].join('\n'));
              }}
              title="把目前的設定轉成 SPSS 語法，放進語法視窗（檔案 → SPSS 語法）"
            >
              貼上語法
            </button>
          )}
          <button className="primary" onClick={() => store.setActive(null)} title="關閉設定面板，回到資料（結果會保留）">
            完成
          </button>
        </div>
      </header>
      <div className="apanel-body">
        <div className={`apanel-vars${isBuilder ? ' builder' : ''}`}>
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
          {isBuilder && (
            <div className="canvas" aria-label="圖表畫布">
              <div className="gallery" role="radiogroup" aria-label="圖表類型">
                {typeOpt?.type === 'choice' &&
                  typeOpt.choices.map((c) => (
                    <button key={c.value} role="radio" aria-checked={curType === c.value} className={`gal${curType === c.value ? ' on' : ''}`} onClick={() => store.updateOptions(block.id, (o) => void (o.opts.type = c.value))} title={c.label}>
                      <GalleryIcon type={c.value} />
                      <span>{c.label}</span>
                    </button>
                  ))}
              </div>
              <div className="canvas-grid">
                {zone('panel', 'cz-panel', '面板')}
                {zone('group', 'cz-group', '分組（圖例）')}
                {zone('y', 'cz-y', curType === 'box' ? 'Y 軸（變數）' : 'Y 軸')}
                <div className="cz-preview">
                  {preview ? (
                    <img src={svgDataUrl(preview)} alt="圖表預覽" />
                  ) : (
                    <span className="cz-empty">{block.status === 'running' ? '繪圖中…' : (block.error?.message ?? block.message ?? '把左側的變數拖曳到 X 軸、Y 軸、分組或面板，圖表會即時更新')}</span>
                  )}
                </div>
                {zone('x', 'cz-x', curType === 'box' ? 'X 軸（分組，可不放）' : 'X 軸')}
              </div>
              {hint && (
                <div className="slot-hint" role="alert">
                  {hint}
                </div>
              )}
            </div>
          )}
          <div className="slots" hidden={isBuilder}>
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
                    onDrop={(e) => dropOn(slot, e)}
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
            {groups.map((g) => {
              const controls = def.options
                .filter((od) => od.group === g && !(isBuilder && od.name === 'type'))
                .map((od) => <OptionControl key={od.name} od={od} block={block} />);
              // 不常用的外觀設定預設收合，對話框才不會太長；改過的設定數量顯示在標題上
              if (COLLAPSED.has(g)) {
                const changed = def.options.filter((od) => od.group === g && block.options.opts[od.name] !== undefined && JSON.stringify(block.options.opts[od.name]) !== JSON.stringify(od.default)).length;
                return (
                  <details className="optgroup collapsible" key={g}>
                    <summary>
                      {g}
                      {changed > 0 && <span className="changed">已修改 {changed} 項</span>}
                    </summary>
                    {controls}
                  </details>
                );
              }
              return (
                <fieldset className="optgroup" key={g}>
                  <legend>{g}</legend>
                  {controls}
                </fieldset>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
