import { tx } from '../i18n';
// 計算變數與篩選條件用的算式：四則運算、括號、比較、邏輯運算與常用函數。
// 這是逐列的資料轉換，不是統計分析；統計計算一律在 R 進行。

export type Val = number | string | boolean | null;
export type Row = (name: string) => Val;
type Node = (row: Row) => Val;

export class ExprError extends Error {}

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string } | { t: 'end' };

const OPS = ['<=', '>=', '<>', '!=', '==', '&&', '||', '+', '-', '*', '/', '^', '(', ')', ',', '<', '>', '=', '&', '|', '!', '~'];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = src.slice(i).match(/^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/)!;
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'" || c === '「') {
      const close = c === '「' ? '」' : c;
      const j = src.indexOf(close, i + 1);
      if (j < 0) throw new ExprError(tx('String is missing its closing quote'));
      out.push({ t: 'str', v: src.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (c === '`') {
      const j = src.indexOf('`', i + 1);
      if (j < 0) throw new ExprError(tx('Variable name is missing its closing `'));
      out.push({ t: 'id', v: src.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      out.push({ t: 'op', v: op });
      i += op.length;
      continue;
    }
    // 全形符號
    const full: Record<string, string> = { '（': '(', '）': ')', '，': ',', '＋': '+', '－': '-', '＊': '*', '×': '*', '／': '/', '÷': '/', '＝': '=', '＜': '<', '＞': '>', '≤': '<=', '≥': '>=', '≠': '!=' };
    if (full[c]) {
      out.push({ t: 'op', v: full[c] });
      i++;
      continue;
    }
    const m = src.slice(i).match(/^[\p{L}_][\p{L}\p{N}_.]*/u);
    if (!m) throw new ExprError(tx('Unrecognized character “{0}”', c));
    out.push({ t: 'id', v: m[0] });
    i += m[0].length;
  }
  out.push({ t: 'end' });
  return out;
}

const num = (v: Val): number | null => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : null);
const truthy = (v: Val): boolean | null => (v === null ? null : typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : v !== '');

/** 解析 YYYY-MM-DD 或 YYYY/MM/DD；不存在的日期（例如 2 月 30 日）視為遺漏 */
export function parseDate(v: Val): { y: number; m: number; d: number } | null {
  if (typeof v !== 'string') return null;
  const mt = v.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!mt) return null;
  const y = Number(mt[1]), m = Number(mt[2]), d = Number(mt[3]);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return { y, m, d };
}
/** 自 1970-01-01 起的天數 */
function dayNumber(v: Val): number | null {
  const p = parseDate(v);
  return p ? Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000) : null;
}

type Fn = (args: Val[]) => Val;
const nums = (args: Val[]) => args.map(num).filter((x): x is number => x !== null);
const unary = (f: (x: number) => number): Fn => (a) => {
  const x = num(a[0]);
  if (x === null) return null;
  const r = f(x);
  return Number.isFinite(r) ? r : null;
};

/** 函數表：[實作, 最少參數, 最多參數] */
export const FUNCTIONS: Record<string, [Fn, number, number, string]> = {
  MEAN: [(a) => { const x = nums(a); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; }, 1, Infinity, 'Mean (ignoring missing values)'],
  SUM: [(a) => { const x = nums(a); return x.length ? x.reduce((s, v) => s + v, 0) : null; }, 1, Infinity, 'Sum (ignoring missing values)'],
  MIN: [(a) => { const x = nums(a); return x.length ? Math.min(...x) : null; }, 1, Infinity, 'Minimum'],
  MAX: [(a) => { const x = nums(a); return x.length ? Math.max(...x) : null; }, 1, Infinity, 'Maximum'],
  NVALID: [(a) => a.filter((v) => v !== null).length, 1, Infinity, 'Number of valid values'],
  NMISS: [(a) => a.filter((v) => v === null).length, 1, Infinity, 'Number of missing values'],
  SQRT: [unary(Math.sqrt), 1, 1, 'Square root'],
  LN: [unary(Math.log), 1, 1, 'Natural logarithm'],
  LOG10: [unary(Math.log10), 1, 1, 'Base-10 logarithm'],
  EXP: [unary(Math.exp), 1, 1, 'Exponential function'],
  ABS: [unary(Math.abs), 1, 1, 'Absolute value'],
  ROUND: [(a) => { const x = num(a[0]); const d = a.length > 1 ? num(a[1]) : 0; if (x === null || d === null) return null; const p = Math.pow(10, d); return (Math.sign(x) * Math.round(Math.abs(x) * p + 1e-9)) / p; }, 1, 2, 'Round (decimal places optional)'],
  TRUNC: [unary(Math.trunc), 1, 1, 'Truncate decimals'],
  IF: [(a) => { const c = truthy(a[0]); return c === null ? null : c ? a[1] : (a[2] ?? null); }, 2, 3, 'IF(condition, value if true, value if false)'],
  MISSING: [(a) => a[0] === null, 1, 1, 'Whether the value is missing'],
  YEAR: [(a) => parseDate(a[0])?.y ?? null, 1, 1, 'Year of a date'],
  MONTH: [(a) => parseDate(a[0])?.m ?? null, 1, 1, 'Month of a date (1–12)'],
  DAY: [(a) => parseDate(a[0])?.d ?? null, 1, 1, 'Day of a date (1–31)'],
  WEEKDAY: [(a) => { const d = dayNumber(a[0]); return d === null ? null : ((((d + 4) % 7) + 7) % 7 || 7); }, 1, 1, 'Day of the week (1 = Monday … 7 = Sunday)'],
  DATEDIFF: [(a) => { const x = dayNumber(a[0]), y = dayNumber(a[1]); return x === null || y === null ? null : x - y; }, 2, 2, 'DATEDIFF(later date, earlier date): difference in days'],
  DATE: [(a) => { const y = num(a[0]), m = num(a[1]), d = num(a[2]); if (y === null || m === null || d === null) return null; const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return parseDate(s) ? s : null; }, 3, 3, 'DATE(year, month, day): build a date'],
};

class Parser {
  private i = 0;
  vars = new Set<string>();
  constructor(private toks: Tok[], private known: Set<string>) {}

  private peek(): Tok {
    return this.toks[this.i];
  }
  private isOp(...ops: string[]): string | null {
    const t = this.peek();
    return t.t === 'op' && ops.includes(t.v) ? t.v : null;
  }
  private isWord(...words: string[]): string | null {
    const t = this.peek();
    return t.t === 'id' && words.includes(t.v.toUpperCase()) && !this.known.has(t.v) ? t.v.toUpperCase() : null;
  }

  parse(): Node {
    const n = this.or();
    if (this.peek().t !== 'end') throw new ExprError(tx('Unexpected content at the end of the expression'));
    return n;
  }

  private or(): Node {
    let left = this.and();
    while (this.isOp('|', '||') || this.isWord('OR')) {
      this.i++;
      const l = left, r = this.and();
      left = (row) => {
        const a = truthy(l(row)), b = truthy(r(row));
        if (a === true || b === true) return true;
        return a === null || b === null ? null : false;
      };
    }
    return left;
  }
  private and(): Node {
    let left = this.not();
    while (this.isOp('&', '&&') || this.isWord('AND')) {
      this.i++;
      const l = left, r = this.not();
      left = (row) => {
        const a = truthy(l(row)), b = truthy(r(row));
        if (a === false || b === false) return false;
        return a === null || b === null ? null : true;
      };
    }
    return left;
  }
  private not(): Node {
    if (this.isOp('!', '~') || this.isWord('NOT')) {
      this.i++;
      const e = this.not();
      return (row) => {
        const v = truthy(e(row));
        return v === null ? null : !v;
      };
    }
    return this.cmp();
  }
  private cmp(): Node {
    const left = this.add();
    const op = this.isOp('=', '==', '!=', '<>', '<', '<=', '>', '>=');
    if (!op) return left;
    this.i++;
    const right = this.add();
    return (row) => {
      const a = left(row), b = right(row);
      if (a === null || b === null) return null;
      const bothNum = typeof a !== 'string' && typeof b !== 'string';
      const x = bothNum ? (num(a) as number) : String(a);
      const y = bothNum ? (num(b) as number) : String(b);
      switch (op) {
        case '=': case '==': return x === y;
        case '!=': case '<>': return x !== y;
        case '<': return x < y;
        case '<=': return x <= y;
        case '>': return x > y;
        default: return x >= y;
      }
    };
  }
  private add(): Node {
    let left = this.mul();
    for (let op = this.isOp('+', '-'); op; op = this.isOp('+', '-')) {
      this.i++;
      const l = left, r = this.mul(), plus = op === '+';
      left = (row) => {
        const a = num(l(row)), b = num(r(row));
        return a === null || b === null ? null : plus ? a + b : a - b;
      };
    }
    return left;
  }
  private mul(): Node {
    let left = this.unary();
    for (let op = this.isOp('*', '/'); op; op = this.isOp('*', '/')) {
      this.i++;
      const l = left, r = this.unary(), times = op === '*';
      left = (row) => {
        const a = num(l(row)), b = num(r(row));
        if (a === null || b === null) return null;
        if (times) return a * b;
        return b === 0 ? null : a / b;
      };
    }
    return left;
  }
  private unary(): Node {
    if (this.isOp('-')) {
      this.i++;
      const e = this.unary();
      return (row) => {
        const v = num(e(row));
        return v === null ? null : -v;
      };
    }
    if (this.isOp('+')) {
      this.i++;
      return this.unary();
    }
    return this.pow();
  }
  private pow(): Node {
    const base = this.atom();
    if (!this.isOp('^')) return base;
    this.i++;
    const exp = this.unary();
    return (row) => {
      const a = num(base(row)), b = num(exp(row));
      if (a === null || b === null) return null;
      const r = Math.pow(a, b);
      return Number.isFinite(r) ? r : null;
    };
  }
  private atom(): Node {
    const t = this.peek();
    this.i++;
    if (t.t === 'num') return () => t.v;
    if (t.t === 'str') return () => t.v;
    if (t.t === 'op' && t.v === '(') {
      const e = this.or();
      if (!this.isOp(')')) throw new ExprError(tx('Missing closing parenthesis )'));
      this.i++;
      return e;
    }
    if (t.t === 'id') {
      if (this.isOp('(') && !this.known.has(t.v)) {
        const name = t.v.toUpperCase();
        const def = FUNCTIONS[name];
        if (!def) throw new ExprError(tx('Unsupported function “{0}”', t.v));
        this.i++;
        const args: Node[] = [];
        if (!this.isOp(')')) {
          args.push(this.or());
          while (this.isOp(',')) {
            this.i++;
            args.push(this.or());
          }
        }
        if (!this.isOp(')')) throw new ExprError(tx('Function {0} is missing its closing parenthesis )', name));
        this.i++;
        if (args.length < def[1] || args.length > def[2]) throw new ExprError(tx('Function {0} has the wrong number of arguments', name));
        return (row) => def[0](args.map((a) => a(row)));
      }
      if (!this.known.has(t.v)) throw new ExprError(tx('Variable “{0}” not found', t.v));
      this.vars.add(t.v);
      const name = t.v;
      return (row) => row(name);
    }
    if (t.t === 'end') throw new ExprError(tx('The expression is incomplete'));
    throw new ExprError(tx('“{0}” is not expected here', (t as { v: string }).v));
  }
}

export interface Compiled {
  eval: Node;
  /** 算式用到的變數名稱 */
  vars: string[];
}

export function compile(src: string, knownVars: Iterable<string>): Compiled {
  if (!src.trim()) throw new ExprError(tx('Enter an expression'));
  const p = new Parser(tokenize(src), new Set(knownVars));
  const node = p.parse();
  return { eval: node, vars: [...p.vars] };
}
