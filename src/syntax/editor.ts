// 語法視窗的編輯輔助：語法上色用的斷詞、自動完成的候選字。只處理文字，不執行語法。
import { SUPPORTED_COMMANDS } from './spss';

export type TokenKind = 'comment' | 'command' | 'sub' | 'string' | 'number' | 'macro' | 'plain';
export interface HlToken {
  kind: TokenKind;
  text: string;
}

const STRUCT = ['DO IF', 'ELSE IF', 'ELSE', 'END IF', 'LOOP', 'END LOOP', 'DO REPEAT', 'END REPEAT', 'DEFINE', 'EXECUTE', 'TITLE', 'SUBTITLE', 'BREAK'];
const HEADS = [...new Set([...SUPPORTED_COMMANDS, ...STRUCT])].sort((a, b) => b.length - a.length);

/** 把語法切成上色用的片段；片段接起來等於原文 */
export function highlight(src: string): HlToken[] {
  const out: HlToken[] = [];
  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let atStart = true; // 下一個非空白字元是指令的開頭
  let inComment = false;
  for (const line of src.split(/(?<=\n)/)) {
    const body = line.replace(/\n$/, '');
    const nl = line.length > body.length ? '\n' : '';
    if (!body.trim()) {
      // 空白行結束目前的指令
      push('plain', line);
      atStart = true;
      inComment = false;
      continue;
    }
    const ends = /\.\s*$/.test(body);
    if (inComment || (atStart && /^\s*(\*|COMMENT\b)/i.test(body))) {
      push('comment', body);
      inComment = !ends;
      atStart = ends;
      push('plain', nl);
      continue;
    }
    let rest = body;
    if (atStart) {
      const lead = rest.match(/^\s*/)![0];
      push('plain', lead);
      rest = rest.slice(lead.length);
      const up = rest.toUpperCase();
      const head = HEADS.find((h) => up.startsWith(h) && !/[\p{L}\p{N}_]/u.test(up[h.length] ?? ''));
      if (head) {
        push('command', rest.slice(0, head.length));
        rest = rest.slice(head.length);
      } else if (rest.startsWith('!')) {
        const m = rest.match(/^![^\s(]*/)!;
        push('macro', m[0]);
        rest = rest.slice(m[0].length);
      }
    }
    const re = /('[^']*'?|"[^"]*"?)|(\/\s*[\p{L}_][\p{L}\p{N}_-]*)|(![\p{L}*\d][\p{L}\p{N}_]*)|((?<![\p{L}\p{N}_.])-?(?:\d+(?:\.\d+)?|\.\d+)(?![\p{L}\p{N}_]))/gu;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rest))) {
      push('plain', rest.slice(last, m.index));
      push(m[1] ? 'string' : m[2] ? 'sub' : m[3] ? 'macro' : 'number', m[0]);
      last = m.index + m[0].length;
    }
    push('plain', rest.slice(last));
    push('plain', nl);
    atStart = ends;
  }
  return out;
}

export interface Completion {
  /** 游標前正在輸入的字（要被取代的部分） */
  prefix: string;
  /** 候選字；最多 8 個 */
  items: { text: string; kind: 'command' | 'variable' | 'keyword' }[];
}

const KEYWORDS = ['VARIABLES', 'STATISTICS', 'BY', 'WITH', 'TO', 'ALL', 'GROUPS', 'PAIRS', 'TESTVAL', 'CRITERIA', 'POSTHOC', 'TABLES', 'CELLS', 'DEPENDENT', 'METHOD', 'ENTER', 'STEPWISE', 'FORWARD', 'BACKWARD', 'STATUS', 'STRATA', 'RANDOM', 'REPEATED', 'SUBJECT', 'COVTYPE', 'FIXED', 'INTERCEPT', 'OUTFILE', 'ADDVARIABLES', 'LAYERED', 'SEPARATE', 'OFF', 'INTO', 'ELSE', 'THRU', 'SYSMIS', 'MISSING', 'MEAN', 'STDDEV', 'TUKEY', 'SCHEFFE', 'BONFERRONI', 'LSD', 'SNK', 'DUNCAN', 'DUNNETT', 'PAIRED', 'CHISQ', 'COUNT', 'ROW', 'COLUMN', 'TOTAL', 'EXPECTED', 'HISTOGRAM', 'SCATTERPLOT', 'BAR', 'LINE', 'PIE', 'ERRORBAR'];

/** 依游標位置找出候選字：指令開頭提示指令名稱，其餘提示變數名稱與常用關鍵字 */
export function complete(src: string, caret: number, varNames: string[]): Completion | null {
  const before = src.slice(0, caret);
  const m = before.match(/[\p{L}\p{N}_#$@.-]+$/u);
  if (!m) return null;
  const prefix = m[0];
  // 游標後面緊接著字元時不提示（正在修改字的中間）
  if (/^[\p{L}\p{N}_]/u.test(src.slice(caret))) return null;
  const upper = prefix.toUpperCase();
  const head = before.slice(0, before.length - prefix.length);
  // 指令開頭：前面是文字開頭、空白行、或以句點結束的一行
  const atStart = /(^|\n\s*\n|\.\s*\n)\s*$/.test(head);
  const items: Completion['items'] = [];
  if (atStart) for (const c of HEADS) if (c.startsWith(upper) && c !== upper) items.push({ text: c, kind: 'command' });
  for (const v of varNames) if (v.toUpperCase().startsWith(upper) && v !== prefix) items.push({ text: v, kind: 'variable' });
  if (!atStart && prefix.length >= 2) for (const k of KEYWORDS) if (k.startsWith(upper) && k !== upper) items.push({ text: k, kind: 'keyword' });
  if (!items.length) return null;
  return { prefix, items: items.slice(0, 8) };
}
