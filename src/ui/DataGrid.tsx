// 資料檢視：試算表形式的虛擬捲動表格。一列一個觀察值，一欄一個變數。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAX_ROWS, displayValue, inferColumn, type Variable } from '../data/model';
import { describeTransform } from '../data/transforms';
import { useStore } from './hooks';
import { MeasureBadge } from './Modal';
import { tx } from '../i18n';

const ROW_H = 26;
const HEAD_H = 30;
const COL_W = 112;
const ROWHEAD_W = 58;
const EXTRA_ROWS = 40;

interface Pos {
  r: number;
  c: number;
}

interface Menu {
  x: number;
  y: number;
  items: { label: string; onClick: () => void; danger?: boolean }[];
}

export function DataGrid(props: { onEditVariable: (id: string) => void }) {
  const store = useStore();
  const { ds } = store;
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, w: 800, h: 500 });
  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 });
  const [focus, setFocus] = useState<Pos>({ r: 0, c: 0 });
  const [edit, setEditState] = useState<{ r: number; c: number; text: string } | null>(null);
  const editRef = useRef<{ r: number; c: number; text: string } | null>(null);
  const setEdit = (e: { r: number; c: number; text: string } | null) => {
    editRef.current = e;
    setEditState(e);
  };
  const [menu, setMenu] = useState<Menu | null>(null);
  const dragging = useRef(false);
  const showLabels = store.settings.showValueLabels;

  const ncol = ds.vars.length;
  const nrowShown = Math.min(MAX_ROWS, ds.nrow + EXTRA_ROWS);
  const totalW = ROWHEAD_W + ncol * COL_W + 48;
  const totalH = HEAD_H + nrowShown * ROW_H;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setView({ top: el.scrollTop, left: el.scrollLeft, w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (el) setView({ top: el.scrollTop, left: el.scrollLeft, w: el.clientWidth, h: el.clientHeight });
  }, []);

  const r0 = Math.max(0, Math.floor(view.top / ROW_H) - 4);
  const r1 = Math.min(nrowShown, Math.ceil((view.top + view.h) / ROW_H) + 4);
  const c0 = Math.max(0, Math.floor(view.left / COL_W) - 2);
  const c1 = Math.min(ncol, Math.ceil((view.left + view.w) / COL_W) + 2);

  const sel = useMemo(
    () => ({ r0: Math.min(anchor.r, focus.r), r1: Math.max(anchor.r, focus.r), c0: Math.min(anchor.c, focus.c), c1: Math.max(anchor.c, focus.c) }),
    [anchor, focus],
  );

  const scrollTo = (p: Pos) => {
    const el = scroller.current;
    if (!el) return;
    const x = ROWHEAD_W + p.c * COL_W;
    const y = HEAD_H + p.r * ROW_H;
    if (x < el.scrollLeft + ROWHEAD_W) el.scrollLeft = x - ROWHEAD_W;
    else if (x + COL_W > el.scrollLeft + el.clientWidth) el.scrollLeft = x + COL_W - el.clientWidth;
    if (y < el.scrollTop + HEAD_H) el.scrollTop = y - HEAD_H;
    else if (y + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H - el.clientHeight;
  };

  const moveTo = (p: Pos, extend = false) => {
    const q = { r: Math.max(0, Math.min(nrowShown - 1, p.r)), c: Math.max(0, Math.min(ncol - 1, p.c)) };
    setFocus(q);
    if (!extend) setAnchor(q);
    scrollTo(q);
  };

  const startEdit = (p: Pos, text?: string) => {
    const v = ds.vars[p.c];
    if (!v) return;
    if (v.transform) {
      store.notify(tx('“{0}” is computed by a rule ({1}) and cannot be edited directly. Edit the rule from the “Transform” menu.', v.name, describeTransform(v.transform, ds)));
      return;
    }
    const cur = ds.cols[v.id][p.r];
    setEdit({ r: p.r, c: p.c, text: text ?? (cur === null || cur === undefined ? '' : String(cur)) });
  };

  const commitEdit = (move?: Pos) => {
    // 按 Enter 提交後輸入框卸載會再觸發一次 blur；用 ref 避免重複寫入（否則會多出一步空的復原）
    const cur = editRef.current;
    editRef.current = null;
    if (cur) {
      const v = store.ds.vars[cur.c];
      const now = v ? store.ds.cols[v.id][cur.r] : null;
      const old = now === null || now === undefined ? '' : String(now);
      if (v && cur.text !== old) store.setCells([{ row: cur.r, id: v.id, text: cur.text }]);
      setEdit(null);
    }
    if (move) moveTo(move);
    scroller.current?.focus();
  };

  const clearSelection = () => {
    const changes = [];
    for (let r = sel.r0; r <= Math.min(sel.r1, ds.nrow - 1); r++)
      for (let c = sel.c0; c <= sel.c1; c++) {
        const v = ds.vars[c];
        if (v && !v.transform && ds.cols[v.id][r] !== null) changes.push({ row: r, id: v.id, value: null });
      }
    store.setCells(changes);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (edit || ncol === 0) return;
    const { r, c } = focus;
    const mod = e.ctrlKey || e.metaKey;
    const page = Math.max(1, Math.floor(view.h / ROW_H) - 2);
    switch (e.key) {
      case 'ArrowUp': moveTo({ r: mod ? 0 : r - 1, c }, e.shiftKey); break;
      case 'ArrowDown': moveTo({ r: mod ? Math.max(0, ds.nrow - 1) : r + 1, c }, e.shiftKey); break;
      case 'ArrowLeft': moveTo({ r, c: mod ? 0 : c - 1 }, e.shiftKey); break;
      case 'ArrowRight': moveTo({ r, c: mod ? ncol - 1 : c + 1 }, e.shiftKey); break;
      case 'PageUp': moveTo({ r: r - page, c }, e.shiftKey); break;
      case 'PageDown': moveTo({ r: r + page, c }, e.shiftKey); break;
      case 'Home': moveTo({ r: mod ? 0 : r, c: 0 }, e.shiftKey); break;
      case 'End': moveTo({ r: mod ? Math.max(0, ds.nrow - 1) : r, c: ncol - 1 }, e.shiftKey); break;
      case 'Tab': moveTo({ r, c: c + (e.shiftKey ? -1 : 1) }); break;
      case 'Enter':
      case 'F2': startEdit(focus); break;
      case 'Delete':
      case 'Backspace': clearSelection(); break;
      default:
        if (mod && e.key.toLowerCase() === 'a') {
          setAnchor({ r: 0, c: 0 });
          setFocus({ r: Math.max(0, ds.nrow - 1), c: ncol - 1 });
          break;
        }
        if (e.key.length === 1 && !mod && !e.altKey) {
          startEdit(focus, e.key);
          break;
        }
        return;
    }
    e.preventDefault();
  };

  const onCopy = (e: React.ClipboardEvent) => {
    if (edit || ncol === 0) return;
    const lines: string[] = [];
    for (let r = sel.r0; r <= Math.min(sel.r1, ds.nrow - 1); r++) {
      const row: string[] = [];
      for (let c = sel.c0; c <= sel.c1; c++) {
        const v = ds.cols[ds.vars[c].id][r];
        row.push(v === null || v === undefined ? '' : String(v));
      }
      lines.push(row.join('\t'));
    }
    e.clipboardData.setData('text/plain', lines.join('\n'));
    e.preventDefault();
  };

  /** 從 Excel 貼上多格資料；超出現有變數的欄會自動新增變數 */
  const onPaste = (e: React.ClipboardEvent) => {
    if (edit) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
    const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const startC = ncol === 0 ? 0 : sel.c0;
    const startR = ncol === 0 ? 0 : sel.r0;
    for (let j = store.ds.vars.length; j < startC + width; j++) {
      const inf = inferColumn(rows.map((r) => r[j - startC] ?? null));
      if (!store.addVariable({ type: inf.type, measure: inf.measure, decimals: inf.decimals })) break;
    }
    const changes = [];
    let skipped = 0;
    for (let i = 0; i < rows.length; i++)
      for (let j = 0; j < rows[i].length; j++) {
        const v = store.ds.vars[startC + j];
        if (!v) continue;
        if (v.transform) {
          skipped++;
          continue;
        }
        changes.push({ row: startR + i, id: v.id, text: rows[i][j] });
      }
    store.setCells(changes);
    if (skipped) store.notify(tx('Data cannot be pasted into variables computed by a rule; they were skipped.'));
    setAnchor({ r: startR, c: startC });
    setFocus({ r: Math.min(nrowShown - 1, startR + rows.length - 1), c: Math.min(store.ds.vars.length - 1, startC + width - 1) });
  };

  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const colMenu = (e: React.MouseEvent, v: Variable, c: number) => {
    e.preventDefault();
    setAnchor({ r: 0, c });
    setFocus({ r: Math.max(0, ds.nrow - 1), c });
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: tx('Sort Ascending'), onClick: () => store.sortBy([{ id: v.id, desc: false }]) },
        { label: tx('Sort Descending'), onClick: () => store.sortBy([{ id: v.id, desc: true }]) },
        { label: tx('Edit Variable Properties…'), onClick: () => props.onEditVariable(v.id) },
        { label: tx('Insert Variable to the Left'), onClick: () => void store.addVariable({}, undefined, c) },
        { label: tx('Delete Variable'), danger: true, onClick: () => store.deleteVariable(v.id) },
      ],
    });
  };

  const rowMenu = (e: React.MouseEvent, r: number) => {
    e.preventDefault();
    if (r >= ds.nrow) return;
    const inSel = r >= sel.r0 && r <= sel.r1 && sel.c0 === 0 && sel.c1 === ncol - 1;
    const rows = inSel ? Array.from({ length: sel.r1 - sel.r0 + 1 }, (_, i) => sel.r0 + i) : [r];
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: tx('Insert Row Above'), onClick: () => store.insertRow(r) },
        { label: tx('Insert Row Below'), onClick: () => store.insertRow(r + 1) },
        { label: rows.length > 1 ? tx('Delete {0} Selected Rows', rows.length) : tx('Delete This Row'), danger: true, onClick: () => store.deleteRows(rows) },
      ],
    });
  };

  if (ncol === 0) return null;

  const cells = [];
  for (let r = r0; r < r1; r++) {
    const filtered = store.filterMask && r < ds.nrow && !store.filterMask[r];
    for (let c = c0; c < c1; c++) {
      const v = ds.vars[c];
      const raw = r < ds.nrow ? ds.cols[v.id][r] : null;
      const selected = r >= sel.r0 && r <= sel.r1 && c >= sel.c0 && c <= sel.c1;
      const isFocus = r === focus.r && c === focus.c;
      const missing = raw !== null && raw !== undefined && v.missing.some((m) => String(m) === String(raw));
      cells.push(
        <div
          key={`${r}:${c}`}
          role="gridcell"
          aria-selected={selected}
          className={`cell${v.type === 'numeric' && !(showLabels && v.valueLabels.length) ? ' num' : ''}${selected ? ' sel' : ''}${isFocus ? ' focus' : ''}${r >= ds.nrow ? ' blank' : ''}${filtered ? ' filtered' : ''}${v.transform ? ' computed' : ''}${missing ? ' usermiss' : ''}`}
          style={{ left: ROWHEAD_W + c * COL_W, top: HEAD_H + r * ROW_H, width: COL_W, height: ROW_H }}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            if (edit) commitEdit();
            dragging.current = true;
            setFocus({ r, c });
            if (!e.shiftKey) setAnchor({ r, c });
          }}
          onMouseEnter={() => dragging.current && setFocus({ r, c })}
          onDoubleClick={() => startEdit({ r, c })}
          title={missing ? tx('User-defined missing value') : undefined}
        >
          {displayValue(raw, v, showLabels)}
        </div>,
      );
    }
  }

  return (
    <div className="grid-wrap">
      <div
        className="grid-scroller"
        ref={scroller}
        tabIndex={0}
        role="grid"
        aria-label={tx('Data View')}
        aria-rowcount={ds.nrow}
        aria-colcount={ncol}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onCut={(e) => {
          onCopy(e);
          clearSelection();
        }}
        onPaste={onPaste}
      >
        <div className="grid-sizer" style={{ width: totalW, height: totalH }}>
          <div className="grid-colhead" style={{ height: HEAD_H, width: totalW }}>
            <div className="grid-corner" style={{ width: ROWHEAD_W, height: HEAD_H }} />
            {ds.vars.slice(c0, c1).map((v, k) => {
              const c = c0 + k;
              return (
                <div
                  key={v.id}
                  role="columnheader"
                  className={`colhead${c >= sel.c0 && c <= sel.c1 ? ' active' : ''}`}
                  style={{ left: ROWHEAD_W + c * COL_W, width: COL_W, height: HEAD_H }}
                  title={tx('{0}{1}{2}\n(Right-click to sort or delete; double-click to edit properties)', v.name, v.label ? tx(': {0}', v.label) : '', v.transform ? `\n${describeTransform(v.transform, ds)}` : '')}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return;
                    setAnchor({ r: 0, c });
                    setFocus({ r: Math.max(0, ds.nrow - 1), c });
                  }}
                  onDoubleClick={() => props.onEditVariable(v.id)}
                  onContextMenu={(e) => colMenu(e, v, c)}
                >
                  <MeasureBadge measure={v.measure} />
                  <span className="colname">{v.name}</span>
                  {v.transform && <span className="fx" aria-label={tx('Computed by a rule')}>ƒ</span>}
                </div>
              );
            })}
            <button className="addcol" style={{ left: ROWHEAD_W + ncol * COL_W, height: HEAD_H }} onClick={() => void store.addVariable()} title={tx('Add Variable')} aria-label={tx('Add Variable')}>
              ＋
            </button>
          </div>
          <div className="grid-rowhead" style={{ width: ROWHEAD_W, height: totalH - HEAD_H }}>
            {Array.from({ length: r1 - r0 }, (_, k) => {
              const r = r0 + k;
              const filtered = store.filterMask && r < ds.nrow && !store.filterMask[r];
              return (
                <div
                  key={r}
                  role="rowheader"
                  className={`rowhead${r >= sel.r0 && r <= sel.r1 ? ' active' : ''}${r >= ds.nrow ? ' blank' : ''}${filtered ? ' filtered' : ''}`}
                  style={{ top: r * ROW_H, height: ROW_H }}
                  title={filtered ? tx('Excluded by the filter; not included in analyses') : undefined}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return;
                    setFocus({ r, c: ncol - 1 });
                    if (!e.shiftKey) setAnchor({ r, c: 0 });
                    else setAnchor((a) => ({ r: a.r, c: 0 }));
                  }}
                  onContextMenu={(e) => rowMenu(e, r)}
                >
                  {r < ds.nrow ? r + 1 : ''}
                </div>
              );
            })}
          </div>
          {cells}
          {edit && (
            <input
              className="cell-editor"
              autoFocus
              aria-label={tx('Edit row {0}, {1}', edit.r + 1, ds.vars[edit.c].name)}
              style={{ left: ROWHEAD_W + edit.c * COL_W, top: HEAD_H + edit.r * ROW_H, width: COL_W, height: ROW_H }}
              value={edit.text}
              onChange={(e) => setEdit({ ...edit, text: e.target.value })}
              onBlur={() => commitEdit()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitEdit({ r: edit.r + 1, c: edit.c });
                } else if (e.key === 'Tab') {
                  e.preventDefault();
                  commitEdit({ r: edit.r, c: edit.c + (e.shiftKey ? -1 : 1) });
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEdit(null);
                  scroller.current?.focus();
                }
                e.stopPropagation();
              }}
            />
          )}
        </div>
      </div>
      {menu && (
        <ul className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          {menu.items.map((it) => (
            <li key={it.label} role="none">
              <button
                role="menuitem"
                className={it.danger ? 'danger' : ''}
                onClick={() => {
                  setMenu(null);
                  it.onClick();
                }}
              >
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
