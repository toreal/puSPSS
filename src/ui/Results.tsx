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
  const d = useMemo(() => toDisplay(table, st, labels), [table, st, labels]);
  return (
    <figure className="rtable">
      <div className="rtools">
        <button
          onClick={async (e) => {
            e.stopPropagation();
            const ok = await copyRich(tableToHtml(d), tableToText(d));
            store.notify(ok ? '已複製表格，可直接貼到 Word（保留表格格式）。' : '瀏覽器不允許複製，請改用匯出功能。', ok ? 'info' : 'error');
          }}
        >
          複製表格
        </button>
      </div>
      <table className="apa">
        {d.title && <caption>{d.title}</caption>}
        <thead>
          {d.head.map((row, i) => (
            <tr key={i} className={i < d.head.length - 1 ? 'super' : ''}>
              {row.map((h, j) => (
                <th key={j} colSpan={h.colSpan} style={{ textAlign: h.align }} className={h.text && i < d.head.length - 1 ? 'spanned' : ''} scope="col">
                  {h.text}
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
                  {c.text}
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
              store.notify('已複製圖表，可直接貼到 Word。');
            } catch {
              store.notify('瀏覽器不允許複製圖片，請改用「另存 PNG」。', 'error');
            }
          }}
        >
          複製圖表
        </button>
        <button
          onClick={async (e) => {
            e.stopPropagation();
            download(await svgToPng(image.svg, image.width, image.height, 3), `${base}.png`, 'image/png');
          }}
        >
          另存 PNG
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            download(fixSvg(image.svg), `${base}.svg`, 'image/svg+xml');
          }}
        >
          另存 SVG
        </button>
      </div>
      {editing ? (
        <input
          className="caption-edit"
          aria-label="圖表標題"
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
          title="按一下修改圖表標題（清空可恢復原標題）"
          onClick={(e) => {
            e.stopPropagation();
            setEditing(true);
          }}
          onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}
        >
          {title || '加上圖表標題…'}
        </figcaption>
      )}
      <img src={svgDataUrl(image.svg)} width={image.width} height={image.height} alt={`${name}${title ? '：' + title : ''}`} />
    </figure>
  );
}

function Items({ items, st, labels, depth, name, blockId, captions }: { items: RItem[]; st: Settings; labels: Record<string, string>; depth: number; name: string; blockId: string; captions?: Record<string, string> }) {
  return (
    <>
      {items.map((it, i) => {
        if (it.type === 'table') return <TableView key={i} table={it} st={st} labels={labels} />;
        if (it.type === 'image') return <ImageView key={i} image={it} st={st} labels={labels} name={name} blockId={blockId} captions={captions} />;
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
      aria-label={`${def.title} 結果`}
      aria-busy={busy}
    >
      <header className="rcard-head">
        <h3>
          {def.title} <span className="en">{def.titleEn}</span>
        </h3>
        {busy && <span className="spinner" role="status" aria-label="計算中" />}
        <div className="rcard-actions" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => store.setActive(block.id)} title="開啟對話框修改選項">
            設定
          </button>
          <button className="icon-btn" aria-label="上移" title="上移" disabled={index === 0} onClick={() => store.moveBlock(block.id, -1)}>
            ↑
          </button>
          <button className="icon-btn" aria-label="下移" title="下移" disabled={index === count - 1} onClick={() => store.moveBlock(block.id, 1)}>
            ↓
          </button>
          <button className="icon-btn" aria-label="在下方插入文字說明" title="在下方插入文字說明" onClick={() => store.addText(block.id)}>
            ✎
          </button>
          <button className="icon-btn danger" aria-label={`刪除 ${def.title}`} title="刪除這個分析" onClick={() => store.removeBlock(block.id)}>
            ✕
          </button>
        </div>
      </header>
      {block.status === 'incomplete' && <p className="rmsg">{block.message ?? '請在對話框指定變數。'}</p>}
      {block.status !== 'incomplete' && !res && (
        <p className="rmsg">{store.engineStatus.state === 'ready' ? '計算中…' : store.engineStatus.state === 'error' ? '統計引擎無法啟動，無法計算。' : '統計引擎載入中，完成後會自動計算。'}</p>
      )}
      {res && !res.ok && block.status !== 'incomplete' && (
        <div className="rerror" role="alert">
          <strong>{block.error?.message ?? '分析無法完成'}</strong>
          {block.error?.hint && <p>可能原因：{block.error.hint}</p>}
          <details>
            <summary>R 的原始錯誤訊息</summary>
            <pre>{res.error}</pre>
          </details>
        </div>
      )}
      {res?.ok && block.status !== 'incomplete' && (
        <>
          <Items items={res.items} st={st} labels={labels} depth={0} name={def.title} blockId={block.id} captions={block.captions} />
          {res.saved?.map((sv, i) => (
            <p className="rnote" key={`s${i}`} onClick={(e) => e.stopPropagation()}>
              <button
                disabled={block.status !== 'idle'}
                onClick={() => {
                  const err = store.saveResultVariable(block.id, i);
                  if (err) store.notify(err, 'error');
                }}
              >
                儲存為新變數
              </button>{' '}
              {sv.label}
            </p>
          ))}
          {block.scope ? (
            <p className="rnote scope" onClick={(e) => e.stopPropagation()}>
              這個結果固定採用語法執行當時的設定：{store.describeScope(block.scope)}。納入 {res.n.toLocaleString()} 個觀察值。{' '}
              <button onClick={() => store.setBlockScope(block.id, null)} title="解除後，這個結果改為跟隨目前的分割、加權與篩選設定">
                改用目前的設定
              </button>
            </p>
          ) : (
            <>
              {store.filter.enabled && <p className="rnote">已套用篩選條件，分析納入 {res.n.toLocaleString()} 個觀察值。</p>}
              {store.split.length > 0 && (
                <p className="rnote">
                  已依「{store.splitNames.join('、')}」分割檔案，每一組各做一次分析{store.splitMode === 'compare' ? '；欄位相同的表格併成一張比較' : ''}。
                </p>
              )}
              {store.weight && <p className="rnote">觀察值已依「{store.weightName}」加權，加權後共 {res.n.toLocaleString()} 個觀察值。</p>}
            </>
          )}
          {warnings.map((w, i) => (
            <p className="rwarn" key={i}>
              ⚠ {w}
            </p>
          ))}
        </>
      )}
      {syntax && (
        <div className="rsyntax" onClick={(e) => e.stopPropagation()}>
          <div className="rtools static">
            <span>R 語法</span>
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(`${def.pkg ? '' : 'library(jmv)\n'}# data <- 你的資料框\n${syntax}`);
                store.notify('已複製 R 語法，可貼到 RStudio 執行。');
              }}
            >
              複製語法
            </button>
          </div>
          <pre>{syntax}</pre>
        </div>
      )}
      {st.showExplain && def.explain && res?.ok && <p className="rexplain">💡 {def.explain}</p>}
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
          aria-label="文字說明"
          placeholder="在這裡輸入文字說明，例如對上方結果的解讀…"
          value={block.text}
          onChange={(e) => store.setText(block.id, e.target.value)}
          onBlur={() => (block.text.trim() ? setEditing(false) : store.removeBlock(block.id))}
        />
      ) : (
        <div className="rtextblock" tabIndex={0} onClick={() => setEditing(true)} onKeyDown={(e) => e.key === 'Enter' && setEditing(true)} title="按一下編輯">
          {block.text}
        </div>
      )}
      <button className="icon-btn danger corner" aria-label="刪除文字說明" onMouseDown={(e) => e.preventDefault()} onClick={() => store.removeBlock(block.id)}>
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
      const title = `${store.fileName} 分析結果`;
      if (mode === 'word') {
        const { reportDocx } = await import('../results/docx');
        download(await reportDocx(store.blocks, st, store.labels(), title), `${store.fileName}_結果.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      } else download(await reportHtml(store.blocks, st, store.labels(), title, 'html'), `${store.fileName}_結果.html`, 'text/html');
    } catch (e) {
      store.notify(`匯出失敗：${(e as Error).message}`, 'error');
    }
  };
  return (
    <section className="results" aria-label="結果檢視器">
      <div className="results-bar">
        <strong>結果</strong>
        <label title="統計量的小數位數">
          小數
          <select value={st.decimals} onChange={(e) => store.setSettings({ decimals: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label title="p 值的小數位數">
          p 值
          <select value={st.pDecimals} onChange={(e) => store.setSettings({ pDecimals: Number(e.target.value) })}>
            {[3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label title="統計術語的顯示語言">
          術語
          <select value={st.termLang} onChange={(e) => store.setSettings({ termLang: e.target.value as Settings['termLang'] })}>
            <option value="zh">中文</option>
            <option value="both">中英對照</option>
            <option value="en">English</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={st.showLabels} onChange={(e) => store.setSettings({ showLabels: e.target.checked })} />
          變數標籤
        </label>
        <label className="check">
          <input type="checkbox" checked={st.showExplain} onChange={(e) => store.setSettings({ showExplain: e.target.checked })} />
          中文解釋
        </label>
        <label className="check">
          <input type="checkbox" checked={st.showSyntax} onChange={(e) => store.setSettings({ showSyntax: e.target.checked })} />
          R 語法
        </label>
        <span className="spacer" />
        <button onClick={() => store.addText()} disabled={store.blocks.length === 0}>
          ＋ 文字
        </button>
        <button onClick={() => void exportReport('html')} disabled={store.blocks.length === 0}>
          匯出 HTML
        </button>
        <button onClick={() => void exportReport('word')} disabled={store.blocks.length === 0}>
          匯出 Word
        </button>
      </div>
      <div className="results-body">
        {store.blocks.length === 0 && (
          <div className="results-empty">
            <p>還沒有分析結果。</p>
            <p>從上方的選單選擇一項分析，在對話框指定變數，結果會即時顯示在這裡。</p>
          </div>
        )}
        {store.blocks.map((b, i) => (b.kind === 'analysis' ? <AnalysisCard key={b.id} block={b} index={i} count={store.blocks.length} /> : <TextCard key={b.id} block={b} />))}
      </div>
    </section>
  );
}
