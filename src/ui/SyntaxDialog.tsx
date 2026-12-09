// SPSS 語法視窗：貼上或輸入 SPSS 語法（支援的指令子集），執行後轉成本系統的資料設定與分析。
import { useEffect, useState } from 'react';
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

let lastText = '';

export function SyntaxDialog(props: { onClose: () => void }) {
  const store = useStore();
  const [text, setText] = useState(lastText);
  const [log, setLog] = useState<SyntaxMessage[]>([]);
  const [running, setRunning] = useState(false);
  // 「貼上語法」送來的語法接在原有內容後面
  useEffect(() => {
    const t = store.takePendingSyntax();
    if (t) setText((cur) => (cur.trim() ? cur.replace(/\s*$/, '') + '\n\n' : '') + t);
  });
  const run = async () => {
    if (running) return;
    lastText = text;
    setRunning(true);
    try {
      setLog(await runSyntax(text, store));
    } finally {
      setRunning(false);
    }
  };
  const errors = log.filter((m) => m.kind === 'error').length;
  return (
    <Modal
      title="SPSS 語法"
      wide
      onClose={() => {
        lastText = text;
        props.onClose();
      }}
      footer={
        <>
          <span className="hint grow">Ctrl+Enter 執行</span>
          <button onClick={() => setText(EXAMPLE)} title="填入一段範例語法（變數名稱以範例資料為準）">
            範例
          </button>
          <button
            onClick={() => {
              lastText = text;
              props.onClose();
            }}
          >
            關閉
          </button>
          <button className="primary" onClick={() => void run()} disabled={running || !text.trim() || store.ds.vars.length === 0}>
            執行
          </button>
        </>
      }
    >
      <textarea
        className="syntax-input"
        aria-label="SPSS 語法"
        spellCheck={false}
        autoFocus
        rows={12}
        placeholder={'在這裡輸入或貼上 SPSS 語法，例如：\nFREQUENCIES VARIABLES=性別.'}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            void run();
          }
        }}
      />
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
        <p className="hint">
          變數清單可以用「a TO c」與 ALL；變數名稱不分大小寫。每個指令只支援最常用的子指令，其餘會被忽略。
        </p>
        <p className="hint">
          分割（SPLIT FILE）、加權（WEIGHT）與篩選（FILTER、SELECT IF）與 SPSS 一樣逐段生效：每個分析採用執行到它那一行時的設定。設定與語法結束時不同的結果，會把當時的設定固定在結果上（結果卡片上有說明，可以解除）。TEMPORARY
          之後的 SELECT IF、SPLIT FILE、WEIGHT 只用於下一個分析。
        </p>
        <p className="hint">
          結構：DO IF／ELSE IF／ELSE／END IF、LOOP／END LOOP（可用 BREAK）、DO REPEAT／END REPEAT、巨集 DEFINE／!ENDDEFINE（!TOKENS、!CHAREND、!ENCLOSE、!CMDEND、!DO、!IF、!LET、!CONCAT）。資料管理：AGGREGATE、VARSTOCASES、CASESTOVARS、FLIP。
          在分析對話框按「貼上語法」，可以把目前的設定轉成 SPSS 語法放進這個視窗。
        </p>
      </details>
    </Modal>
  );
}
