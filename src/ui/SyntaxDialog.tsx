// SPSS 語法視窗：貼上或輸入 SPSS 語法（支援的指令子集），執行後轉成本系統的資料設定與分析。
// 編輯區有語法上色與自動完成；內容會記在瀏覽器裡，也可以開啟、儲存 .sps 檔。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { download } from '../data/io';
import { complete, highlight } from '../syntax/editor';
import { runSyntax, type SyntaxMessage } from '../syntax/run';
import { SUPPORTED_COMMANDS } from '../syntax/spss';
import { useStore } from './hooks';
import { Modal } from './Modal';

const EXAMPLE = `* 每個指令以句點結尾；* 開頭的是註解。
DO IF (期末考 >= 80).
  COMPUTE 等第 = 3.
ELSE IF (期末考 >= 60).
  COMPUTE 等第 = 2.
ELSE.
  COMPUTE 等第 = 1.
END IF.
TEMPORARY.
SELECT IF (性別 = 1).
FREQUENCIES VARIABLES=性別 年級.
DESCRIPTIVES VARIABLES=期中考 期末考 /STATISTICS=MEAN STDDEV MIN MAX.
T-TEST GROUPS=性別(1 2) /VARIABLES=期末考.
ONEWAY 期末考 BY 年級 /POSTHOC=SCHEFFE LSD.
REGRESSION /DEPENDENT 期末考 /METHOD=STEPWISE 期中考 讀書時數 前測.`;

const STORE_KEY = 'pustat.syntax';
function remembered(): string {
  try {
    return localStorage.getItem(STORE_KEY) ?? '';
  } catch {
    return '';
  }
}
function remember(text: string) {
  try {
    localStorage.setItem(STORE_KEY, text);
  } catch {
    /* 瀏覽器不允許儲存時，只在這次工作階段保留 */
  }
}

let lastText: string | null = null;

export function SyntaxDialog(props: { onClose: () => void }) {
  const store = useStore();
  const [text, setTextRaw] = useState(() => lastText ?? remembered());
  const [log, setLog] = useState<SyntaxMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [hideHints, setHideHints] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const back = useRef<HTMLPreElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const setText = (t: string | ((cur: string) => string)) =>
    setTextRaw((cur) => {
      const next = typeof t === 'function' ? t(cur) : t;
      lastText = next;
      remember(next);
      return next;
    });
  // 「貼上語法」送來的語法接在原有內容後面
  useEffect(() => {
    const t = store.takePendingSyntax();
    if (t) setText((cur) => (cur.trim() ? cur.replace(/\s*$/, '') + '\n\n' : '') + t);
  });
  const run = async () => {
    if (running) return;
    setRunning(true);
    try {
      setLog(await runSyntax(text, store));
    } finally {
      setRunning(false);
    }
  };
  const tokens = useMemo(() => highlight(text), [text]);
  const names = store.ds.vars.map((v) => v.name);
  const hints = hideHints ? null : complete(text, caret, names);
  const accept = (i: number) => {
    if (!hints) return;
    const it = hints.items[i] ?? hints.items[0];
    const start = caret - hints.prefix.length;
    const next = text.slice(0, start) + it.text + text.slice(caret);
    setText(next);
    const pos = start + it.text.length;
    setCaret(pos);
    setPick(0);
    pendingCaret.current = pos;
  };
  // 採用提示後把游標放到補上的字後面；要在畫面更新的同一刻完成，否則接著打的字會插到錯的位置
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    const pos = pendingCaret.current;
    pendingCaret.current = null;
    area.current?.focus();
    area.current?.setSelectionRange(pos, pos);
  });
  const errors = log.filter((m) => m.kind === 'error').length;
  return (
    <Modal
      title="SPSS 語法"
      wide
      onClose={props.onClose}
      footer={
        <>
          <span className="hint grow">Ctrl+Enter 執行；Tab 採用提示</span>
          <input
            ref={file}
            type="file"
            accept=".sps,.txt,text/plain"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setText(await f.text());
              setLog([]);
            }}
          />
          <button onClick={() => file.current?.click()} title="開啟 SPSS 語法檔（.sps）">
            開啟…
          </button>
          <button onClick={() => download(text, `${store.fileName || '語法'}.sps`, 'text/plain;charset=utf-8')} disabled={!text.trim()} title="把語法存成 .sps 檔">
            儲存
          </button>
          <button onClick={() => setText(EXAMPLE)} title="填入一段範例語法（變數名稱以範例資料為準）">
            範例
          </button>
          <button onClick={props.onClose}>關閉</button>
          <button className="primary" onClick={() => void run()} disabled={running || !text.trim() || store.ds.vars.length === 0}>
            執行
          </button>
        </>
      }
    >
      <div className="syntax-editor">
        <pre className="syntax-hl" aria-hidden="true" ref={back}>
          {tokens.map((t, i) => (
            <span key={i} className={`hl-${t.kind}`}>
              {t.text}
            </span>
          ))}
          {'\n'}
        </pre>
        <textarea
          ref={area}
          className="syntax-input"
          aria-label="SPSS 語法"
          spellCheck={false}
          autoFocus
          wrap="off"
          placeholder={'在這裡輸入或貼上 SPSS 語法，例如：\nFREQUENCIES VARIABLES=性別.'}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setPick(0);
            setHideHints(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onScroll={(e) => {
            if (back.current) {
              back.current.scrollTop = e.currentTarget.scrollTop;
              back.current.scrollLeft = e.currentTarget.scrollLeft;
            }
          }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void run();
            } else if (hints && e.key === 'Tab') {
              e.preventDefault();
              accept(pick);
            } else if (hints && e.key === 'ArrowDown' && e.altKey) {
              e.preventDefault();
              setPick((pick + 1) % hints.items.length);
            } else if (hints && e.key === 'Escape') {
              // 先關掉提示；再按一次 Esc 才關閉視窗
              e.preventDefault();
              e.stopPropagation();
              setHideHints(true);
            }
          }}
        />
      </div>
      <div className="syntax-hints" aria-label="自動完成的提示" role="listbox">
        {hints ? (
          hints.items.map((it, i) => (
            <button key={it.text} role="option" aria-selected={i === pick} className={`hint-item ${it.kind}${i === pick ? ' on' : ''}`} onMouseDown={(e) => (e.preventDefault(), accept(i))} title={it.kind === 'variable' ? '變數' : it.kind === 'command' ? '指令' : '關鍵字'}>
              {it.text}
            </button>
          ))
        ) : (
          <span className="hint">輸入時會提示指令、變數名稱與常用關鍵字</span>
        )}
      </div>
      {log.length > 0 && (
        <ul className="syntax-log" aria-label="執行結果" role="status">
          {log.map((m, i) => (
            <li key={i} className={m.kind}>
              <span className="where">第 {m.line} 行</span>
              <code>{m.head}</code>
              <span>
                {m.kind === 'ok' ? '✓ ' : m.kind === 'error' ? '✕ ' : '註：'}
                {m.text}
              </span>
            </li>
          ))}
        </ul>
      )}
      {log.length > 0 && errors === 0 && <p className="hint">全部執行完成，結果已加到右側的結果檢視器。</p>}
      <details className="syntax-help">
        <summary>支援的指令（SPSS 語法的子集）</summary>
        <p className="hint">{SUPPORTED_COMMANDS.join('、')}</p>
        <p className="hint">變數清單可以用「a TO c」與 ALL；變數名稱不分大小寫。每個指令只支援最常用的子指令，其餘會被忽略。</p>
        <p className="hint">
          分割（SPLIT FILE）、加權（WEIGHT）與篩選（FILTER、SELECT IF）與 SPSS 一樣逐段生效：每個分析採用執行到它那一行時的設定。設定與語法結束時不同的結果，會把當時的設定固定在結果上（結果卡片上有說明，可以解除）。TEMPORARY
          之後的 SELECT IF、SPLIT FILE、WEIGHT 只用於下一個分析。
        </p>
        <p className="hint">
          結構：DO IF／ELSE IF／ELSE／END IF、LOOP／END LOOP（可用 BREAK）、DO REPEAT／END REPEAT、巨集 DEFINE／!ENDDEFINE（!TOKENS、!CHAREND、!ENCLOSE、!CMDEND、!DO、!IF、!LET、!CONCAT）。資料管理：AGGREGATE、VARSTOCASES、CASESTOVARS、FLIP。
          在分析對話框按「貼上語法」，可以把目前的設定轉成 SPSS 語法放進這個視窗。語法會記在這個瀏覽器裡，下次開啟時還在。
        </p>
      </details>
    </Modal>
  );
}
