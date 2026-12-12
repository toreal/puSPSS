// 說明機制的介面：表格內可點開的統計名詞、名詞解釋對話框、「該用哪一種分析？」引導。
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ANALYSIS_BY_ID } from '../analyses/defs';
import { CHOOSER, type ChooserNode, type ChooserOption } from '../help/chooser';
import { GLOSSARY, GLOSSARY_BY_ID } from '../help/glossary';
import { tx } from '../i18n';
import { useStore } from './hooks';
import { Modal } from './Modal';

const POP_WIDTH = 340;

/** 結果表格裡的統計名詞：點一下在旁邊顯示解釋 */
export function Term({ id, children }: { id: string; children: ReactNode }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => {
      if (e.type === 'keydown') {
        if ((e as KeyboardEvent).key !== 'Escape') return;
        e.stopPropagation();
      }
      if (e.type === 'mousedown' && e.target instanceof Node && (ref.current?.contains(e.target) || (e.target as HTMLElement).closest?.('.term-pop'))) return;
      setPos(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [pos]);
  const g = GLOSSARY_BY_ID[id];
  if (!g) return <>{children}</>;
  return (
    <>
      <button
        ref={ref}
        className="term"
        aria-expanded={!!pos}
        title={tx('What does this mean?')}
        onClick={(e) => {
          e.stopPropagation();
          if (pos) return setPos(null);
          const r = e.currentTarget.getBoundingClientRect();
          const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_WIDTH - 8));
          // 下方空間不夠時改顯示在上方
          setPos(r.bottom + 190 > window.innerHeight ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
        }}
      >
        {children}
      </button>
      {pos && (
        <span className="term-pop" role="note" style={{ ...pos, width: POP_WIDTH }} onClick={(e) => e.stopPropagation()}>
          <strong>{tx(g.name)}</strong>
          <span>{tx(g.def)}</span>
        </span>
      )}
    </>
  );
}

/** 說明 → 統計名詞解釋 */
export function GlossaryDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = GLOSSARY.filter((g) => !q || [g.name, tx(g.name), g.def, tx(g.def)].some((s) => s.toLowerCase().includes(q)));
  return (
    <Modal title={tx('Glossary of Statistical Terms')} onClose={onClose} wide>
      <input type="search" className="gloss-search" aria-label={tx('Search terms')} placeholder={tx('Search terms')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <p className="hint">{tx('In the results, terms with a dotted underline can be clicked to show the same explanation.')}</p>
      <dl className="gloss">
        {shown.map((g) => (
          <div key={g.id}>
            <dt>{tx(g.name)}</dt>
            <dd>{tx(g.def)}</dd>
          </div>
        ))}
      </dl>
      {shown.length === 0 && <p className="hint">{tx('No matching term.')}</p>}
    </Modal>
  );
}

/** 說明 → 該用哪一種分析？ */
export function ChooserDialog({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const [path, setPath] = useState<number[]>([]);
  const hasData = store.ds.vars.length > 0;
  // 選了答案之後原本的按鈕會消失：把焦點移到新的內容上，鍵盤（含 Esc）才能繼續操作
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (path.length) body.current?.focus();
  }, [path]);
  // 依目前走過的選項找到所在的問題；最後一步若是建議就停在那個選項
  let node: ChooserNode = CHOOSER;
  let result: ChooserOption | null = null;
  const trail: string[] = [];
  for (const i of path) {
    const opt = node.options[i];
    trail.push(opt.label);
    if (opt.next) node = opt.next;
    else result = opt;
  }
  return (
    <Modal
      title={tx('Which Analysis Should I Use?')}
      onClose={onClose}
      footer={
        <>
          <button disabled={path.length === 0} onClick={() => setPath(path.slice(0, -1))}>
            {tx('Back')}
          </button>
          <button disabled={path.length === 0} onClick={() => setPath([])}>
            {tx('Start over')}
          </button>
          <span className="spacer" />
          <button className="primary" onClick={onClose}>
            {tx('Close')}
          </button>
        </>
      }
    >
      <div className="chooser" ref={body} tabIndex={-1}>
      {trail.length > 0 && (
        <ol className="chooser-trail" aria-label={tx('Your answers')}>
          {trail.map((t, i) => (
            <li key={i}>
              <button className="link-btn" onClick={() => setPath(path.slice(0, i))} title={tx('Change this answer')}>
                {tx(t)}
              </button>
            </li>
          ))}
        </ol>
      )}
      {result ? (
        <div className="chooser-result">
          <h3>{tx('Suggested analysis')}</h3>
          <ul>
            {(result.pick ?? []).map((id) => {
              const def = ANALYSIS_BY_ID[id];
              if (!def) return null;
              return (
                <li key={id}>
                  <div>
                    <strong>{tx(def.menuLabel ?? def.title)}</strong>
                    <span className="hint">{tx('Menu: {0}', tx(def.menu))}</span>
                  </div>
                  <button
                    className="primary"
                    disabled={!hasData}
                    onClick={() => {
                      store.addAnalysis(id);
                      onClose();
                    }}
                  >
                    {tx('Open')}
                  </button>
                </li>
              );
            })}
          </ul>
          {result.note && <p>{tx(result.note)}</p>}
          {!hasData && <p className="hint">{tx('Open a data file first; then the analysis can be started from here.')}</p>}
        </div>
      ) : (
        <>
          <h3 className="chooser-q">{tx(node.question)}</h3>
          <div className="chooser-options">
            {node.options.map((o, i) => (
              <button key={i} onClick={() => setPath([...path, i])}>
                <strong>{tx(o.label)}</strong>
                {o.hint && <span>{tx(o.hint)}</span>}
              </button>
            ))}
          </div>
        </>
      )}
      </div>
    </Modal>
  );
}
