// 結果檢視器：依執行順序累積每個分析的表格與圖表。
import { memo, useMemo, useState } from 'react';
import { ANALYSIS_BY_ID, rSyntax } from '../analyses/defs';
import { friendlyWarning } from '../analyses/errors';
import { download } from '../data/io';
import type { AnalysisBlock, Settings, TextBlock } from '../data/store';
import type { RImage, RItem, RTable } from '../engine/types';
import { reportHtml } from '../results/export';
import { imageCaption, tableToHtml, tableToText, toDisplay } from '../results/format';
import { tr } from '../results/i18n';
import { fixSvg, svgDataUrl, svgToPng } from '../results/svg';
import { useStore } from './hooks';
import { Plot3DView } from './Plot3DView';
import { Term } from './Help';
import { interpret } from '../help/interpret';
import type { AnalysisDef } from '../analyses/types';
import { enTitle, getLang, tx } from '../i18n';

async function copyRich(html: string, text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return true;
    }
  } catch {
    /* 改用下方的後備方案 */
  }
  // 後備：選取隱藏的 HTML 節點後執行複製
  const div = document.createElement('div');
  div.innerHTML = html;
  div.style.cssText = 'position:fixed;left:-9999px;top:0;';
  document.body.appendChild(div);
  const range = document.createRange();
  range.selectNodeContents(div);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  sel?.removeAllRanges();
  div.remove();
  return ok;
}

const TableView = memo(function TableView({ table, st, labels }: { table: RTable; st: Settings; labels: Record<string, string> }) {
  const store = useStore();
  const lang = getLang();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 切換介面語言時表格文字要重新產生
  const d = useMemo(() => toDisplay(table, st, labels), [table, st, labels, lang]);
  return (
    <figure className="rtable">
      <div className="rtools">
        <button
          onClick={async (e) => {
            e.stopPropagation();
            const ok = await copyRich(tableToHtml(d), tableToText(d));
            store.notify(ok ? tx('Table copied. You can paste it straight into Word (table formatting is kept).') : tx('The browser did not allow copying. Please use Export instead.'), ok ? 'info' : 'error');
          }}
        >
          {tx('Copy table')}
        </button>
      </div>
      <table className="apa">
        {d.title && <caption>{d.titleTerm ? <Term id={d.titleTerm}>{d.title}</Term> : d.title}</caption>}
        <thead>
          {d.head.map((row, i) => (
            <tr key={i} className={i < d.head.length - 1 ? 'super' : ''}>
              {row.map((h, j) => (
                <th key={j} colSpan={h.colSpan} style={{ textAlign: h.align }} className={h.text && i < d.head.length - 1 ? 'spanned' : ''} scope="col">
                  {h.term ? <Term id={h.term}>{h.text}</Term> : h.text}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {d.body.map((row, i) => (
            <tr key={i} className={d.groupStart[i] ? 'group-start' : ''}>
              {row.map((c, j) => (
                <td key={j} style={{ textAlign: c.align }} className={c.indent ? 'indent' : ''}>
                  {c.term ? <Term id={c.term}>{c.text}</Term> : c.text}
                  {c.sup && <sup>{c.sup}</sup>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {d.notes.length > 0 && (
        <figcaption>
          {d.notes.map((n, i) => (
            // 註解已經過 sanitizeHtml，只保留 sub、sup、i、b、em
            <div key={i} dangerouslySetInnerHTML={{ __html: n }} />
          ))}
        </figcaption>
      )}
    </figure>
  );
});

function ImageView({ image, st, labels, name, blockId, captions }: { image: RImage; st: Settings; labels: Record<string, string>; name: string; blockId: string; captions?: Record<string, string> }) {
  const store = useStore();
  const [editing, setEditing] = useState(false);
  const title = imageCaption(image, st, labels, captions);
  const commit = (text: string) => {
    setEditing(false);
    if (text.trim() !== title) store.setCaption(blockId, image.title || image.name, text);
  };
  const base = `${name}${title ? '_' + title : ''}`.replace(/[\\/:*?"<>|\s]+/g, '_');
  return (
    <figure className="rimage">
      <div className="rtools">
        <button
          onClick={async (e) => {
            e.stopPropagation();
            try {
              const png = await svgToPng(image.svg, image.width, image.height);
              await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
              store.notify(tx('Chart copied. You can paste it straight into Word.'));
            } catch {
              store.notify(tx('The browser did not allow copying images. Please use “Save as PNG” instead.'), 'error');
            }
          }}
        >
          {tx('Copy chart')}
        </button>
        <button
          onClick={async (e) => {
            e.stopPropagation();
            download(await svgToPng(image.svg, image.width, image.height, 3), `${base}.png`, 'image/png');
          }}
        >
          {tx('Save as PNG')}
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            download(fixSvg(image.svg), `${base}.svg`, 'image/svg+xml');
          }}
        >
          {tx('Save as SVG')}
        </button>
      </div>
      {editing ? (
        <input
          className="caption-edit"
          aria-label={tx('Chart title')}
          autoFocus
          defaultValue={title}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
            else if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <figcaption
          className={title ? 'editable' : 'editable empty'}
          role="button"
          tabIndex={0}
          title={tx('Click to edit the chart title (clear it to restore the original title)')}
          onClick={(e) => {
            e.stopPropagation();
            setEditing(true);
          }}
          onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}
        >
          {title || tx('Add a chart title…')}
        </figcaption>
      )}
      <img src={svgDataUrl(image.svg)} width={image.width} height={image.height} alt={`${name}${title ? tx(': ') + title : ''}`} />
    </figure>
  );
}

function Items({ items, st, labels, depth, name, blockId, captions }: { items: RItem[]; st: Settings; labels: Record<string, string>; depth: number; name: string; blockId: string; captions?: Record<string, string> }) {
  return (
    <>
      {items.map((it, i) => {
        if (it.type === 'table') return <TableView key={i} table={it} st={st} labels={labels} />;
        if (it.type === 'image') return <ImageView key={i} image={it} st={st} labels={labels} name={name} blockId={blockId} captions={captions} />;
        if (it.type === 'plot3d') return <Plot3DView key={i} item={it} name={name} />;
        if (it.type === 'group')
          return (
            <div className="rgroup" key={i}>
              {it.title && (depth === 0 ? <h4>{tr(it.title, st.termLang)}</h4> : <h5>{st.showLabels && labels[it.title] ? labels[it.title] : tr(it.title, st.termLang)}</h5>)}
              <Items items={it.items} st={st} labels={labels} depth={depth + 1} name={name} blockId={blockId} captions={captions} />
            </div>
          );
        if (it.type === 'text' && it.name.startsWith('pu_error')) return <p key={i} className="rwarn">⚠ {it.content}</p>;
        if (it.type === 'text') return <pre key={i} className="rtext">{it.content}</pre>;
        return null;
      })}
    </>
  );
}

/** 依實際結果產生的解讀（目前涵蓋 t 檢定、變異數分析、相關、卡方、線性迴歸） */
function ReadingBox({ def, block, st, labels }: { def: AnalysisDef; block: AnalysisBlock; st: Settings; labels: Record<string, string> }) {
  const lang = getLang();
  const items = block.result?.ok ? block.result.items : null;
  const readings = useMemo(
    () =>
      items
        ? interpret(def.id, items, block.options, {
            label: (s) => (st.showLabels && labels[s] ? labels[s] : s),
            term: (s) => tr(s, st.termLang),
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 切換介面語言時解讀要重新產生
    [def.id, items, block.options, st.showLabels, st.termLang, labels, lang],
  );
  if (!readings.length) return null;
  return (
    <section className="rread" aria-label={tx('How to read this result')}>
      <h4>📖 {tx('How to read this result')}</h4>
      {readings.map((r, i) => (
        <div key={i}>
          {r.head && readings.length > 1 && <h5>{r.head}</h5>}
          <ul>
            {r.lines.map((l, j) => (
              <li key={j}>{l}</li>
            ))}
          </ul>
        </div>
      ))}
      <p className="hint">{tx('This reading is generated automatically from the numbers above, using the conventional .05 significance level. Check it against the tables and what you have learned in class.')}</p>
    </section>
  );
}

function AnalysisCard({ block, index, count }: { block: AnalysisBlock; index: number; count: number }) {
  const store = useStore();
  const def = ANALYSIS_BY_ID[block.defId];
  const st = store.settings;
  const labels = useMemo(() => store.labels(), [store.ds.vars]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!def) return null;
  const active = store.activeBlock === block.id;
  const res = block.result;
  const syntax = st.showSyntax ? rSyntax(def, block.options) : null;
  const warnings = res?.ok ? res.warnings.map(friendlyWarning).filter((w): w is string => !!w) : [];
  const busy = block.status === 'running' || (block.status === 'stale' && store.engineStatus.state === 'ready');
  return (
    <article
      className={`rcard${active ? ' active' : ''}${busy ? ' busy' : ''}`}
      onClick={() => store.setActive(block.id)}
      aria-label={tx('{0} results', tx(def.title))}
      aria-busy={busy}
    >
      <header className="rcard-head">
        <h3>
          {tx(def.title)} <span className="en">{enTitle(def)}</span>
        </h3>
        {busy && <span className="spinner" role="status" aria-label={tx('Computing')} />}
        <div className="rcard-actions" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => store.setActive(block.id)} title={tx('Open the dialog to change options')}>
            {tx('Settings')}
          </button>
          <button className="icon-btn" aria-label={tx('Move up')} title={tx('Move up')} disabled={index === 0} onClick={() => store.moveBlock(block.id, -1)}>
            ↑
          </button>
          <button className="icon-btn" aria-label={tx('Move down')} title={tx('Move down')} disabled={index === count - 1} onClick={() => store.moveBlock(block.id, 1)}>
            ↓
          </button>
          <button className="icon-btn" aria-label={tx('Insert a text note below')} title={tx('Insert a text note below')} onClick={() => store.addText(block.id)}>
            ✎
          </button>
          <button className="icon-btn danger" aria-label={tx('Delete {0}', tx(def.title))} title={tx('Delete this analysis')} onClick={() => store.removeBlock(block.id)}>
            ✕
          </button>
        </div>
      </header>
      {block.status === 'incomplete' && <p className="rmsg">{block.message ?? tx('Assign variables in the dialog.')}</p>}
      {block.status !== 'incomplete' && !res && (
        <p className="rmsg">{store.engineStatus.state === 'ready' ? tx('Computing…') : store.engineStatus.state === 'error' ? tx('The statistics engine failed to start, so nothing can be computed.') : tx('The statistics engine is loading; computation will start automatically when it is ready.')}</p>
      )}
      {res && !res.ok && block.status !== 'incomplete' && (
        <div className="rerror" role="alert">
          <strong>{block.error?.message ?? tx('The analysis could not be completed')}</strong>
          {block.error?.hint && <p>{tx('Possible cause: ')}{block.error.hint}</p>}
          <details>
            <summary>{tx('Original R error message')}</summary>
            <pre>{res.error}</pre>
          </details>
        </div>
      )}
      {res?.ok && block.status !== 'incomplete' && (
        <>
          <Items items={res.items} st={st} labels={labels} depth={0} name={tx(def.title)} blockId={block.id} captions={block.captions} />
          {res.saved?.map((sv, i) => (
            <p className="rnote" key={`s${i}`} onClick={(e) => e.stopPropagation()}>
              <button
                disabled={block.status !== 'idle'}
                onClick={() => {
                  const err = store.saveResultVariable(block.id, i);
                  if (err) store.notify(err, 'error');
                }}
              >
                {tx('Save as new variable')}
              </button>{' '}
              {sv.label}
            </p>
          ))}
          {block.scope ? (
            <p className="rnote scope" onClick={(e) => e.stopPropagation()}>
              {tx('This result is fixed to the settings in effect when the syntax was run: ')}{store.describeScope(block.scope)}{tx('. Includes')} {res.n.toLocaleString()} {tx('cases.')}{' '}
              <button onClick={() => store.setBlockScope(block.id, null)} title={tx('Once released, this result follows the current split, weight and filter settings')}>
                {tx('Use current settings')}
              </button>
            </p>
          ) : (
            <>
              {store.filter.enabled && <p className="rnote">{tx('Filter applied; the analysis includes')} {res.n.toLocaleString()} {tx('cases.')}</p>}
              {store.split.length > 0 && (
                <p className="rnote">
                  {tx('The file is split by “{0}”; the analysis is run once for each group', store.splitNames.join(tx(', ')))}{store.splitMode === 'compare' ? tx('; tables with the same columns are combined into one for comparison') : ''}{tx('.')}
                </p>
              )}
              {store.weight && <p className="rnote">{tx('Cases are weighted by “')}{store.weightName}{tx('”, giving a weighted total of')} {res.n.toLocaleString()} {tx('cases.')}</p>}
            </>
          )}
          {warnings.map((w, i) => (
            <p className="rwarn" key={i}>
              ⚠ {w}
            </p>
          ))}
        </>
      )}
      {st.showExplain && res?.ok && block.status !== 'incomplete' && <ReadingBox def={def} block={block} st={st} labels={labels} />}
      {syntax && (
        <div className="rsyntax" onClick={(e) => e.stopPropagation()}>
          <div className="rtools static">
            <span>{tx('R syntax')}</span>
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(tx('{0}# data <- your data frame\n{1}', def.pkg ? '' : 'library(jmv)\n', syntax));
                store.notify(tx('R syntax copied. You can paste it into RStudio and run it.'));
              }}
            >
              {tx('Copy syntax')}
            </button>
          </div>
          <pre>{syntax}</pre>
        </div>
      )}
      {st.showExplain && def.explain && res?.ok && <p className="rexplain">💡 {tx(def.explain)}</p>}
    </article>
  );
}

function TextCard({ block }: { block: TextBlock }) {
  const store = useStore();
  const [editing, setEditing] = useState(block.text === '');
  return (
    <article className="rcard text">
      {editing ? (
        <textarea
          autoFocus
          aria-label={tx('Text note')}
          placeholder={tx('Type a note here, e.g. your interpretation of the results above…')}
          value={block.text}
          onChange={(e) => store.setText(block.id, e.target.value)}
          onBlur={() => (block.text.trim() ? setEditing(false) : store.removeBlock(block.id))}
        />
      ) : (
        <div className="rtextblock" tabIndex={0} onClick={() => setEditing(true)} onKeyDown={(e) => e.key === 'Enter' && setEditing(true)} title={tx('Click to edit')}>
          {block.text}
        </div>
      )}
      <button className="icon-btn danger corner" aria-label={tx('Delete text note')} onMouseDown={(e) => e.preventDefault()} onClick={() => store.removeBlock(block.id)}>
        ✕
      </button>
    </article>
  );
}

export function Results() {
  const store = useStore();
  const st = store.settings;
  const exportReport = async (mode: 'html' | 'word') => {
    try {
      const title = tx('{0} analysis results', store.fileName);
      if (mode === 'word') {
        const { reportDocx } = await import('../results/docx');
        download(await reportDocx(store.blocks, st, store.labels(), title), tx('{0}_results.docx', store.fileName), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      } else download(await reportHtml(store.blocks, st, store.labels(), title, 'html'), tx('{0}_results.html', store.fileName), 'text/html');
    } catch (e) {
      store.notify(tx('Export failed: {0}', (e as Error).message), 'error');
    }
  };
  return (
    <section className="results" aria-label={tx('Results viewer')}>
      <div className="results-bar">
        <strong>{tx('Results')}</strong>
        <label title={tx('Decimal places for statistics')}>
          {tx('Dec. places')}
          <select value={st.decimals} onChange={(e) => store.setSettings({ decimals: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label title={tx('Decimal places for p values')}>
          {tx('p value')}
          <select value={st.pDecimals} onChange={(e) => store.setSettings({ pDecimals: Number(e.target.value) })}>
            {[3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        {/* 統計術語只有中文對照；其他介面語言一律顯示 jmv 的英文原文，不需要這個選項 */}
        {getLang() === 'zh' && (
          <label title={tx('Display language for statistical terms')}>
            {tx('Terms')}
            <select value={st.termLang} onChange={(e) => store.setSettings({ termLang: e.target.value as Settings['termLang'] })}>
              <option value="zh">{tx('Chinese')}</option>
              <option value="both">{tx('Chinese + English')}</option>
              <option value="en">English</option>
            </select>
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={st.showLabels} onChange={(e) => store.setSettings({ showLabels: e.target.checked })} />
          {tx('Variable labels')}
        </label>
        <label className="check">
          <input type="checkbox" checked={st.showExplain} onChange={(e) => store.setSettings({ showExplain: e.target.checked })} />
          {tx('Plain-language explanation')}
        </label>
        <label className="check">
          <input type="checkbox" checked={st.showSyntax} onChange={(e) => store.setSettings({ showSyntax: e.target.checked })} />
          {tx('R syntax')}
        </label>
        <span className="spacer" />
        <button onClick={() => store.addText()} disabled={store.blocks.length === 0}>
          {tx('+ Text')}
        </button>
        <button onClick={() => void exportReport('html')} disabled={store.blocks.length === 0}>
          {tx('Export HTML')}
        </button>
        <button onClick={() => void exportReport('word')} disabled={store.blocks.length === 0}>
          {tx('Export Word')}
        </button>
      </div>
      <div className="results-body">
        {store.blocks.length === 0 && (
          <div className="results-empty">
            <p>{tx('No results yet.')}</p>
            <p>{tx('Choose an analysis from the menu above and assign variables in the dialog; the results will appear here immediately.')}</p>
          </div>
        )}
        {store.blocks.map((b, i) => (b.kind === 'analysis' ? <AnalysisCard key={b.id} block={b} index={i} count={store.blocks.length} /> : <TextCard key={b.id} block={b} />))}
      </div>
    </section>
  );
}
