// SPSS 語法視窗：貼上或輸入 SPSS 語法（支援的指令子集），執行後轉成本系統的資料設定與分析。
// 編輯區有語法上色與自動完成；內容會記在瀏覽器裡，也可以開啟、儲存 .sps 檔。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { download } from '../data/io';
import { complete, highlight } from '../syntax/editor';
import { runSyntax, type SyntaxMessage } from '../syntax/run';
import { SUPPORTED_COMMANDS } from '../syntax/spss';
import { useStore } from './hooks';
import { Modal } from './Modal';
import { tx } from '../i18n';

const EXAMPLE = `* Each command ends with a period; lines starting with * are comments.
DO IF (final_exam >= 80).
  COMPUTE score_band = 3.
ELSE IF (final_exam >= 60).
  COMPUTE score_band = 2.
ELSE.
  COMPUTE score_band = 1.
END IF.
TEMPORARY.
SELECT IF (gender = 1).
FREQUENCIES VARIABLES=gender year_level.
DESCRIPTIVES VARIABLES=midterm_exam final_exam /STATISTICS=MEAN STDDEV MIN MAX.
T-TEST GROUPS=gender(1 2) /VARIABLES=final_exam.
ONEWAY final_exam BY year_level /POSTHOC=SCHEFFE LSD.
REGRESSION /DEPENDENT final_exam /METHOD=STEPWISE midterm_exam study_hours pretest.`;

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
      title={tx('SPSS Syntax')}
      wide
      onClose={props.onClose}
      footer={
        <>
          <span className="hint grow">{tx('Ctrl+Enter to run; Tab to accept a suggestion')}</span>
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
          <button onClick={() => file.current?.click()} title={tx('Open an SPSS syntax file (.sps)')}>
            {tx('Open…')}
          </button>
          <button onClick={() => download(text, `${store.fileName || tx('Syntax')}.sps`, 'text/plain;charset=utf-8')} disabled={!text.trim()} title={tx('Save the syntax as a .sps file')}>
            {tx('Save')}
          </button>
          <button onClick={() => setText(tx(EXAMPLE))} title={tx('Insert example syntax (variable names follow the sample data)')}>
            {tx('Example')}
          </button>
          <button onClick={props.onClose}>{tx('Close')}</button>
          <button className="primary" onClick={() => void run()} disabled={running || !text.trim() || store.ds.vars.length === 0}>
            {tx('Run')}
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
          aria-label={tx('SPSS Syntax')}
          spellCheck={false}
          autoFocus
          wrap="off"
          placeholder={tx('Type or paste SPSS syntax here, for example:\nFREQUENCIES VARIABLES=gender.')}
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
      <div className="syntax-hints" aria-label={tx('Autocomplete suggestions')} role="listbox">
        {hints ? (
          hints.items.map((it, i) => (
            <button key={it.text} role="option" aria-selected={i === pick} className={`hint-item ${it.kind}${i === pick ? ' on' : ''}`} onMouseDown={(e) => (e.preventDefault(), accept(i))} title={it.kind === 'variable' ? tx('Variables') : it.kind === 'command' ? tx('Command') : tx('Keyword')}>
              {it.text}
            </button>
          ))
        ) : (
          <span className="hint">{tx('Commands, variable names and common keywords are suggested as you type')}</span>
        )}
      </div>
      {log.length > 0 && (
        <ul className="syntax-log" aria-label={tx('Run log')} role="status">
          {log.map((m, i) => (
            <li key={i} className={m.kind}>
              <span className="where">{tx('Line {0}', m.line)}</span>
              <code>{m.head}</code>
              <span>
                {m.kind === 'ok' ? '✓ ' : m.kind === 'error' ? '✕ ' : tx('Note: ')}
                {m.text}
              </span>
            </li>
          ))}
        </ul>
      )}
      {log.length > 0 && errors === 0 && <p className="hint">{tx('All commands have run; the results were added to the output viewer on the right.')}</p>}
      <details className="syntax-help">
        <summary>{tx('Supported commands (a subset of SPSS syntax)')}</summary>
        <p className="hint">{SUPPORTED_COMMANDS.join(tx(', '))}</p>
        <p className="hint">{tx('Variable lists may use “a TO c” and ALL; variable names are not case-sensitive. Each command supports only its most common subcommands; the rest are ignored.')}</p>
        <p className="hint">
          {tx('Splitting (SPLIT FILE), weighting (WEIGHT) and filtering (FILTER, SELECT IF) take effect step by step as in SPSS: each analysis uses the settings in force when its line is run. Results whose settings differ from those at the end of the syntax have those settings pinned to them (explained on the result card; this can be released). SELECT IF, SPLIT FILE and WEIGHT after TEMPORARY apply only to the next analysis.')}
        </p>
        <p className="hint">
          {tx('Structures: DO IF/ELSE IF/ELSE/END IF, LOOP/END LOOP (BREAK allowed), DO REPEAT/END REPEAT, macros DEFINE/!ENDDEFINE (!TOKENS, !CHAREND, !ENCLOSE, !CMDEND, !DO, !IF, !LET, !CONCAT). Data management: AGGREGATE, VARSTOCASES, CASESTOVARS, FLIP. Click “Paste Syntax” in an analysis dialog to convert the current settings to SPSS syntax and put it in this window. The syntax is remembered in this browser and will still be here next time.')}
        </p>
      </details>
    </Modal>
  );
}
