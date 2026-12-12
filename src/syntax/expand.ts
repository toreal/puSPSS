import { tx } from '../i18n';
// SPSS 語法的前置處理：巨集（DEFINE … !ENDDEFINE）與 DO REPEAT … END REPEAT 的文字展開。
// 展開後得到一般的指令清單，再交給 spss.ts 解析。只支援常用的子集，不支援的寫法會回報錯誤。

export interface RawCommand {
  /** 指令在原始語法中的起始行（展開出來的指令沿用呼叫處的行號） */
  line: number;
  text: string;
  /** 展開時發現的錯誤；有錯誤的指令不會執行 */
  error?: string;
}

/** 把語法切成一個個指令：以行尾的句點或空白行結束；* 開頭的是註解 */
export function splitCommands(src: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let cur: string[] = [];
  let start = 0;
  const flush = () => {
    const text = cur.join('\n').trim().replace(/\.$/, '').trim();
    if (text && !/^(\*|COMMENT\b)/i.test(text)) out.push({ line: start, text: text.replace(/\/\*[\s\S]*?\*\//g, ' ') });
    cur = [];
  };
  src.split(/\r?\n/).forEach((ln, i) => {
    if (!ln.trim()) return flush();
    if (!cur.length) start = i + 1;
    cur.push(ln);
    if (/\.\s*$/.test(ln)) flush();
  });
  flush();
  return out;
}

type ArgKind = { kind: 'tokens'; n: number } | { kind: 'charend'; ch: string } | { kind: 'enclose'; open: string; close: string } | { kind: 'cmdend' };
interface MacroArg {
  /** 關鍵字引數的名稱（不含 !）；位置引數為 null */
  name: string | null;
  spec: ArgKind;
  def: string;
}
interface Macro {
  name: string;
  args: MacroArg[];
  body: string;
}

const WORD = "[\\p{L}\\p{N}_#$@.]";
/** 巨集變數名稱後面的字元（句點是指令結尾，不算名稱的一部分） */
const MWORD = "[\\p{L}\\p{N}_#$@]";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 以「完整的字」取代（前後不是識別字元），不分大小寫 */
function replaceWord(text: string, word: string, value: string): string {
  return text.replace(new RegExp(`(?<!${WORD}|!)${esc(word)}(?!${WORD})`, 'giu'), () => value);
}

/** 巨集引數與呼叫用的簡單斷詞：引號字串、單一符號、其餘連續字元 */
function mtokens(s: string): string[] {
  return s.match(/'[^']*'|"[^"]*"|[()=/,]|[^\s()=/,'"]+/g) ?? [];
}
const unquote = (s: string) => (/^(['"]).*\1$/.test(s) ? s.slice(1, -1) : s);

function parseArgs(decl: string): MacroArg[] {
  const out: MacroArg[] = [];
  // 以最外層的 '/' 分隔各個引數
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of decl) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === '/' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    const m = t.match(/^(!POS(?:ITIONAL)?|[^\s=]+)\s*=?\s*([\s\S]*)$/i);
    if (!m) throw new Error(tx('Cannot parse macro argument “{0}”', t));
    const positional = /^!POS/i.test(m[1]);
    const rest = m[2];
    let spec: ArgKind;
    let mm: RegExpMatchArray | null;
    if ((mm = rest.match(/!TOKENS\s*\(\s*(\d+)\s*\)/i))) spec = { kind: 'tokens', n: Number(mm[1]) };
    else if ((mm = rest.match(/!CHAREND\s*\(\s*(['"])(.)\1\s*\)/i))) spec = { kind: 'charend', ch: mm[2] };
    else if ((mm = rest.match(/!ENCLOSE\s*\(\s*(['"])(.)\1\s*,\s*(['"])(.)\3\s*\)/i))) spec = { kind: 'enclose', open: mm[2], close: mm[4] };
    else if (/!CMDEND/i.test(rest)) spec = { kind: 'cmdend' };
    else throw new Error(tx('Macro argument “{0}” must specify !TOKENS(n), !CHAREND(\'char\'), !ENCLOSE(\'(\', \')\') or !CMDEND', m[1]));
    const d = rest.match(/!DEFAULT\s*\(([^)]*)\)/i);
    out.push({ name: positional ? null : m[1].replace(/^!/, ''), spec, def: d ? d[1].trim() : '' });
  }
  return out;
}

/** 依引數的宣告，從呼叫的 token 中取出各引數的值 */
function bindArgs(macro: Macro, call: string): Record<string, string> {
  const toks = mtokens(call);
  const vals: Record<string, string> = {};
  const take = (spec: ArgKind, i: number): [string, number] => {
    if (spec.kind === 'tokens') return [toks.slice(i, i + spec.n).join(' '), i + spec.n];
    if (spec.kind === 'cmdend') return [toks.slice(i).join(' '), toks.length];
    if (spec.kind === 'charend') {
      const j = toks.indexOf(spec.ch, i);
      return j < 0 ? [toks.slice(i).join(' '), toks.length] : [toks.slice(i, j).join(' '), j + 1];
    }
    if (toks[i] !== spec.open) throw new Error(tx('The argument of macro {0} must start with {1}', macro.name, spec.open));
    let depth = 0;
    for (let j = i; j < toks.length; j++) {
      if (toks[j] === spec.open) depth++;
      else if (toks[j] === spec.close && --depth === 0) return [toks.slice(i + 1, j).join(' '), j + 1];
    }
    throw new Error(tx('The argument of macro {0} is missing {1}', macro.name, spec.close));
  };
  let i = 0, pos = 0;
  const positional = macro.args.filter((a) => a.name === null);
  const keyed = macro.args.filter((a) => a.name !== null);
  const isKey = (j: number) => toks[j + 1] === '=' && keyed.some((a) => a.name!.toUpperCase() === toks[j].replace(/^!/, '').toUpperCase());
  for (const a of positional) {
    pos++;
    if (i >= toks.length || isKey(i)) {
      vals[String(pos)] = a.def;
      continue;
    }
    const [v, next] = take(a.spec, i);
    vals[String(pos)] = v;
    i = next;
  }
  for (const a of keyed) vals[a.name!.toUpperCase()] = a.def;
  while (i < toks.length) {
    if (toks[i] === '/') {
      i++;
      continue;
    }
    if (!isKey(i)) throw new Error(tx('Macro {0} cannot parse argument “{1}”', macro.name, toks[i]));
    const a = keyed.find((k) => k.name!.toUpperCase() === toks[i].replace(/^!/, '').toUpperCase())!;
    const [v, next] = take(a.spec, i + 2);
    vals[a.name!.toUpperCase()] = v;
    i = next;
  }
  vals['*'] = positional.map((_, k) => vals[String(k + 1)]).join(' ');
  return vals;
}

/** 巨集函數：!CONCAT、!QUOTE、!UNQUOTE、!UPCASE、!LENGTH */
function macroFunctions(text: string): string {
  let prev = '';
  let guard = 0;
  while (prev !== text && guard++ < 50) {
    prev = text;
    text = text.replace(/!(CONCAT|QUOTE|UNQUOTE|UPCASE|LENGTH)\s*\(([^()]*)\)/gi, (_m, fn: string, arg: string) => {
      const parts = arg.split(',').map((x) => unquote(x.trim()));
      switch (fn.toUpperCase()) {
        case 'CONCAT':
          return parts.join('');
        case 'QUOTE':
          return `'${parts[0]}'`;
        case 'UNQUOTE':
          return parts[0];
        case 'UPCASE':
          return parts[0].toUpperCase();
        default:
          return String(parts[0].length);
      }
    });
  }
  return text;
}

/** 展開 !DO … !DOEND、!IF … !IFEND、!LET（由內而外） */
function macroControl(body: string): string {
  let guard = 0;
  for (;;) {
    if (guard++ > 500) throw new Error(tx('The macro\'s !DO/!IF structure is too complex or is not closed'));
    // 最內層的 !DO：最後一個 !DO 與它後面第一個 !DOEND
    const dos = [...body.matchAll(/!DO\b(?!END)/gi)];
    const ifs = [...body.matchAll(/!IF\b(?!END)/gi)];
    const lastDo = dos.length ? dos[dos.length - 1].index! : -1;
    const lastIf = ifs.length ? ifs[ifs.length - 1].index! : -1;
    if (lastDo < 0 && lastIf < 0) break;
    if (lastDo > lastIf) {
      const end = body.slice(lastDo).search(/!DOEND\b/i);
      if (end < 0) throw new Error(tx('!DO has no matching !DOEND'));
      const inner = body.slice(lastDo, lastDo + end);
      let out = '';
      let m: RegExpMatchArray | null;
      if ((m = inner.match(/^!DO\s+(![^\s=]+)\s+!IN\s*\(([^)]*)\)([\s\S]*)$/i))) {
        for (const v of mtokens(macroFunctions(m[2]))) out += replaceBang(m[3], m[1], v);
      } else if ((m = inner.match(/^!DO\s+(![^\s=]+)\s*=\s*(-?\d+)\s+!TO\s+(-?\d+)(?:\s+!BY\s+(-?\d+))?([\s\S]*)$/i))) {
        const from = Number(m[2]), to = Number(m[3]), by = m[4] ? Number(m[4]) : 1;
        if (by === 0 || Math.abs((to - from) / by) > 1000) throw new Error(tx('A !DO loop may run at most 1,000 times'));
        for (let k = from; by > 0 ? k <= to : k >= to; k += by) out += replaceBang(m[5], m[1], String(k));
      } else throw new Error(tx('!DO must be written as “!DO !i = 1 !TO 3” or “!DO !v !IN (list)”'));
      body = body.slice(0, lastDo) + out + body.slice(lastDo + end).replace(/^!DOEND\b\.?/i, '');
    } else {
      const end = body.slice(lastIf).search(/!IFEND\b/i);
      if (end < 0) throw new Error(tx('!IF has no matching !IFEND'));
      const inner = body.slice(lastIf, lastIf + end);
      const m = inner.match(/^!IF\s*\(([\s\S]*?)\)\s*!THEN([\s\S]*?)(?:!ELSE([\s\S]*))?$/i);
      if (!m) throw new Error(tx('!IF must be written as “!IF (a !EQ b) !THEN … !ELSE … !IFEND”'));
      const c = macroFunctions(m[1]).match(/^\s*([\s\S]*?)\s*(!EQ|!NE|=|<>|~=)\s*([\s\S]*?)\s*$/i);
      if (!c) throw new Error(tx('!IF conditions support only !EQ and !NE'));
      const eq = unquote(c[1].trim()).toUpperCase() === unquote(c[3].trim()).toUpperCase();
      const yes = /^(!EQ|=)$/i.test(c[2]) ? eq : !eq;
      body = body.slice(0, lastIf) + (yes ? m[2] : (m[3] ?? '')) + body.slice(lastIf + end).replace(/^!IFEND\b\.?/i, '');
    }
  }
  // !LET !x = 值：之後出現的 !x 以該值取代
  for (let g = 0; g < 100; g++) {
    const m = body.match(/!LET\s+(![^\s=]+)\s*=\s*([^\n.]*)\.?/i);
    if (!m) break;
    const value = unquote(macroFunctions(m[2]).trim());
    body = body.slice(0, m.index!) + replaceBang(body.slice(m.index! + m[0].length), m[1], value);
  }
  return body;
}

/** 取代巨集變數（!name）；名稱後面不能緊接識別字元 */
function replaceBang(text: string, name: string, value: string): string {
  return text.replace(new RegExp(`${esc(name)}(?!${MWORD})`, 'giu'), () => value);
}

function expandMacro(m: Macro, call: string): string {
  const vals = bindArgs(m, call);
  let body = m.body;
  // 名稱長的先取代，避免 !var 把 !var2 的前半段吃掉
  for (const k of Object.keys(vals).sort((a, b) => b.length - a.length)) body = replaceBang(body, '!' + k, vals[k]);
  return macroFunctions(macroControl(body));
}

/** DO REPEAT 的代換清單：支援數值範圍 1 TO 5、變數範圍 a TO c、以及 v1 TO v5 這種新變數的寫法 */
function standIns(list: string, varNames: string[]): string[] {
  const toks = mtokens(list).filter((t) => t !== ',');
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].toUpperCase() === 'TO' && out.length && toks[i + 1] !== undefined) {
      const a = out[out.length - 1], b = toks[++i];
      const ia = varNames.findIndex((v) => v.toUpperCase() === a.toUpperCase()), ib = varNames.findIndex((v) => v.toUpperCase() === b.toUpperCase());
      if (/^-?\d+$/.test(a) && /^-?\d+$/.test(b)) {
        for (let k = Number(a) + 1; k <= Number(b); k++) out.push(String(k));
      } else if (ia >= 0 && ib >= ia) out.push(...varNames.slice(ia + 1, ib + 1));
      else {
        const ma = a.match(/^(.*?)(\d+)$/), mb = b.match(/^(.*?)(\d+)$/);
        if (!ma || !mb || ma[1].toUpperCase() !== mb[1].toUpperCase() || Number(mb[2]) < Number(ma[2])) throw new Error(tx('Cannot parse “{0} TO {1}”', a, b));
        for (let k = Number(ma[2]) + 1; k <= Number(mb[2]); k++) out.push(ma[1] + String(k).padStart(ma[2].startsWith('0') ? ma[2].length : 0, '0'));
      }
    } else out.push(toks[i]);
  }
  return out;
}

/** 展開巨集與 DO REPEAT，回傳一般指令的清單 */
export function expandSyntax(src: string, varNames: string[] = []): RawCommand[] {
  const macros = new Map<string, Macro>();
  const run = (cmds: { line: number; text: string }[], depth: number, lineOverride?: number): RawCommand[] => {
    const out: RawCommand[] = [];
    const at = (c: { line: number }) => lineOverride ?? c.line;
    for (let i = 0; i < cmds.length; i++) {
      const c = cmds[i];
      const head = c.text.replace(/\s+/g, ' ').trim();
      try {
        if (/^DEFINE\b/i.test(head)) {
          const m = c.text.match(/^\s*DEFINE\s+([^\s(]+)\s*\(([\s\S]*)$/i);
          if (!m) throw new Error(tx('DEFINE must be written as “DEFINE !name (arguments)”'));
          // 引數宣告到對應的右括號為止，之後是巨集內容的第一個指令
          let dp = 1, k = 0;
          for (; k < m[2].length && dp > 0; k++) {
            if (m[2][k] === '(') dp++;
            else if (m[2][k] === ')') dp--;
          }
          if (dp !== 0) throw new Error(tx('The DEFINE argument declaration is missing a closing parenthesis'));
          const body: string[] = [];
          const first = m[2].slice(k).trim();
          let j = i + 1;
          let closed = /!ENDDEFINE\s*$/i.test(first);
          if (first) body.push(first.replace(/!ENDDEFINE\s*$/i, '').trim());
          for (; !closed && j < cmds.length; j++) {
            // !ENDDEFINE 可能自成一個指令，也可能接在巨集最後一段文字（例如 !IFEND）的後面
            if (/!ENDDEFINE\s*$/i.test(cmds[j].text.trim())) {
              const before = cmds[j].text.trim().replace(/!ENDDEFINE\s*$/i, '').trim();
              if (before) body.push(before);
              closed = true;
              j++;
              break;
            }
            body.push(cmds[j].text);
          }
          if (!closed) throw new Error(tx('Macro {0} is missing !ENDDEFINE', m[1]));
          macros.set(m[1].toUpperCase(), { name: m[1], args: parseArgs(m[2].slice(0, k - 1)), body: body.filter(Boolean).join('.\n') + '.' });
          i = j - 1;
          continue;
        }
        if (/^DO REPEAT\b/i.test(head)) {
          let j = i + 1;
          const body: { line: number; text: string }[] = [];
          for (; j < cmds.length && !/^END REPEAT\b/i.test(cmds[j].text.trim()); j++) body.push(cmds[j]);
          if (j >= cmds.length) throw new Error(tx('DO REPEAT is missing END REPEAT'));
          const sets = c.text.replace(/^\s*DO\s+REPEAT\s*/i, '').split('/').map((p) => {
            const mm = p.match(/^\s*([^\s=]+)\s*=\s*([\s\S]+)$/);
            if (!mm) throw new Error(tx('DO REPEAT must be written as “DO REPEAT standin = list [/ standin = list]”'));
            return { name: mm[1], values: standIns(mm[2], varNames) };
          });
          const n = sets[0].values.length;
          if (!n || sets.some((s) => s.values.length !== n)) throw new Error(tx('In DO REPEAT, the lists of all stand-in names must have the same length'));
          const expanded: { line: number; text: string }[] = [];
          for (let k = 0; k < n; k++)
            for (const b of body) {
              let text = b.text;
              for (const s of [...sets].sort((x, y) => y.name.length - x.name.length)) text = replaceWord(text, s.name, s.values[k]);
              expanded.push({ line: b.line, text });
            }
          out.push(...run(expanded, depth, lineOverride));
          i = j;
          continue;
        }
        // 巨集呼叫：指令的第一個字是巨集名稱
        const firstWord = head.split(/[\s(]/)[0].toUpperCase();
        const macro = macros.get(firstWord);
        if (macro) {
          if (depth > 20) throw new Error(tx('Macro calls are nested too deeply (a macro may be calling itself)'));
          const text = expandMacro(macro, c.text.trim().slice(firstWord.length));
          out.push(...run(splitCommands(text), depth + 1, at(c)));
          continue;
        }
        // 沒有引數的巨集可以出現在指令中間（例如代表一串變數）
        let text = c.text;
        for (const m of macros.values()) if (m.args.length === 0 && new RegExp(`${esc(m.name)}(?!${MWORD})`, 'iu').test(text)) text = replaceBang(text, m.name, expandMacro(m, '').replace(/\.\s*$/, ''));
        out.push({ line: at(c), text });
      } catch (e) {
        out.push({ line: at(c), text: c.text, error: (e as Error).message });
      }
    }
    return out;
  };
  return run(splitCommands(src), 0);
}
