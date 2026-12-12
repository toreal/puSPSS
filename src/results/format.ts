// 把 R 回傳的結構化表格轉成可顯示的表格模型（APA 樣式）。
// 這裡只做排版：折疊列、數字格式、翻譯；不做任何統計計算。
import type { RCell, RColumn, RTable } from '../engine/types';
import { termLang, tr, type TermLang } from './i18n';
import { termId } from '../help/glossary';
import { tx } from '../i18n';

export interface FormatSettings {
  /** 統計量小數位數 */
  decimals: number;
  /** p 值小數位數 */
  pDecimals: number;
  termLang: TermLang;
  /** 以變數標籤取代變數名稱 */
  showLabels: boolean;
}

export const DEFAULT_FORMAT: FormatSettings = { decimals: 2, pDecimals: 3, termLang: 'zh', showLabels: true };

export interface HeadCell {
  text: string;
  colSpan: number;
  align: 'left' | 'right' | 'center';
  /** 可以點開的名詞解釋（glossary 的 id） */
  term?: string;
}

export interface BodyCell {
  text: string;
  align: 'left' | 'right';
  /** 註腳代號，例如 a、b */
  sup?: string;
  indent?: boolean;
  /** 可以點開的名詞解釋（glossary 的 id） */
  term?: string;
}

export interface DisplayTable {
  title: string;
  /** 表格標題可以點開的名詞解釋 */
  titleTerm?: string;
  head: HeadCell[][];
  body: BodyCell[][];
  /** 每一列是否為一組的第一列（APA 表格不畫線，僅加大間距） */
  groupStart: boolean[];
  notes: string[];
}

const withTerm = (id: string | undefined) => (id ? { term: id } : {});

function stripLeadingZero(s: string): string {
  return s.replace(/^(-?)0\./, '$1.');
}

export function formatNumber(v: number, col: Pick<RColumn, 'type' | 'format' | 'name' | 'title'>, st: FormatSettings): string {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'NaN' : v > 0 ? '∞' : '-∞';
  const fmt = col.format ? col.format.split(',') : [];
  if (fmt.includes('pvalue')) {
    const lim = Math.pow(10, -st.pDecimals);
    if (v < lim) return `< ${stripLeadingZero(lim.toFixed(st.pDecimals))}`;
    return stripLeadingZero(v.toFixed(st.pDecimals));
  }
  if (col.type === 'integer') return String(Math.round(v));
  if (fmt.includes('pc')) return `${(v * 100).toFixed(1)} %`;
  const base = col.name.replace(/\[.*\]$/, '');
  // 折疊欄（例如描述統計的「變數[n]」）以方括號內的鍵判斷是否為個數
  const key = col.name.match(/\[(.*)\]$/)?.[1] ?? '';
  if (Number.isInteger(v) && (/^(df\d?|n|N|counts?|freq)$/.test(base) || /^(df\d?|N)$/.test(col.title) || /^(n|missing)$/i.test(key))) return String(v);
  if (fmt.includes('zto')) return stripLeadingZero(v.toFixed(Math.max(st.decimals, 3)));
  const abs = Math.abs(v);
  if (abs >= 1e7) return v.toExponential(st.decimals);
  if (abs !== 0 && abs < Math.pow(10, -st.decimals) / 2) return v.toExponential(st.decimals);
  return v.toFixed(st.decimals);
}

function isEmpty(c: RCell | undefined): boolean {
  return !c || c.v === null || c.v === undefined || c.v === '';
}

interface Folded {
  base: string;
  /** key -> 原始欄索引；'' 表示未折疊的欄 */
  byKey: Map<string, number>;
  first: RColumn;
}

/** 把 jmv 的 HTML 片段限制在安全的子集（僅保留 sub、sup、i、b、em） */
export function sanitizeHtml(s: string): string {
  const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.replace(/&lt;(\/?)(sub|sup|i|b|em)&gt;/g, '<$1$2>');
}

export function plainText(s: string): string {
  return s.replace(/<[^>]+>/g, '');
}

export function toDisplay(t: RTable, st: FormatSettings, labels: Record<string, string> = {}): DisplayTable {
  const label = (s: string) => (st.showLabels && labels[s] ? labels[s] : s);
  const term = (s: string) => {
    const translated = tr(s, st.termLang);
    return translated === s ? label(s) : translated;
  };

  // 1. 依欄名的 [key] 後綴分組（折疊欄）
  const folded: Folded[] = [];
  const keys: string[] = [];
  t.columns.forEach((c, i) => {
    const m = c.name.match(/^(.*)\[(.*)\]$/);
    const base = m ? m[1] : c.name;
    const key = m ? m[2] : '';
    if (m && !keys.includes(key)) keys.push(key);
    let f = folded.find((x) => x.base === base);
    if (!f) {
      f = { base, byKey: new Map(), first: c };
      folded.push(f);
    }
    f.byKey.set(key, i);
    if (!f.first.title && c.title) f.first = { ...f.first, title: c.title };
    if (!f.first.superTitle && c.superTitle) f.first = { ...f.first, superTitle: c.superTitle };
  });
  const subKeys = keys.length ? keys : [''];

  // 2. 表頭（含上層標題）
  const hasSuper = folded.some((f) => f.first.superTitle);
  const isText = (f: Folded) => f.first.type === 'text';
  const head: HeadCell[][] = [];
  if (hasSuper) {
    const row: HeadCell[] = [];
    for (const f of folded) {
      const sup = f.first.superTitle ? term(f.first.superTitle) : '';
      const last = row[row.length - 1];
      if (last && sup && last.text === sup) last.colSpan++;
      else row.push({ text: sup, colSpan: 1, align: 'center', ...withTerm(termId(f.first.superTitle)) });
    }
    head.push(row);
  }
  head.push(folded.map((f) => ({ text: term(f.first.title), colSpan: 1, align: isText(f) ? 'left' : 'right', ...withTerm(termId(f.first.title, f.first.superTitle)) })));

  // 3. 表身
  const notes: string[] = [];
  const noteIndex = (n: string) => {
    let i = notes.indexOf(n);
    if (i < 0) {
      notes.push(n);
      i = notes.length - 1;
    }
    return String.fromCharCode(97 + (i % 26));
  };
  const body: BodyCell[][] = [];
  const groupStart: boolean[] = [];
  const lastShown: (string | null)[] = folded.map(() => null);

  // 分割檔案「比較群組」的合併表格：換到下一組時，重新顯示被合併隱藏的重複文字（例如變數名稱）
  const splitCols = t.columns.map((c, i) => (c.name.startsWith('pu_split') ? i : -1)).filter((i) => i >= 0);
  for (const row of t.rows) {
    if (splitCols.some((i) => row[i]?.f && row[i].f! & 1)) folded.forEach((f, i) => { if (!f.base.startsWith('pu_split')) lastShown[i] = null; });
    let firstOfRow = true;
    for (const key of subKeys) {
      const cells = folded.map((f) => {
        const idx = f.byKey.get(key) ?? (firstOfRow ? f.byKey.get('') : undefined);
        return idx === undefined ? undefined : { cell: row[idx], col: t.columns[idx] };
      });
      const foldedHasValue = folded.some((f, i) => (f.byKey.has(key) || f.byKey.has('')) && !isEmpty(cells[i]?.cell));
      if (!foldedHasValue) continue;
      // 折疊的子列若只有說明欄有值（統計量全空）就略過
      if (keys.length && !folded.some((f, i) => f.byKey.has(key) && f.first.type !== 'text' && !isEmpty(cells[i]?.cell))) {
        const anyKeyed = folded.some((f, i) => f.byKey.has(key) && !isEmpty(cells[i]?.cell));
        if (!anyKeyed) continue;
      }
      const out: BodyCell[] = [];
      let begins = false;
      cells.forEach((c, i) => {
        const f = folded[i];
        const align: 'left' | 'right' = isText(f) ? 'left' : 'right';
        if (!c || isEmpty(c.cell)) {
          out.push({ text: '', align });
          return;
        }
        const v = c.cell.v;
        let text: string;
        if (typeof v === 'number') text = c.col.type === 'text' ? String(v) : formatNumber(v, c.col, st);
        else if (typeof v === 'boolean') text = v ? tx('Yes') : tx('No');
        else if (v === 'NaN' || v === 'Inf' || v === '-Inf') text = c.col.type === 'text' ? String(v) : v === 'NaN' ? 'NaN' : v === 'Inf' ? '∞' : '-∞';
        else text = c.col.type === 'text' ? term(String(v)) : String(v);
        if (c.cell.sy) text += c.cell.sy;
        if (c.col.combineBelow) {
          if (lastShown[i] === text) text = '';
          else lastShown[i] = text;
        }
        const bc: BodyCell = { text, align: typeof v === 'number' ? 'right' : align };
        if (c.cell.fn?.length) bc.sup = c.cell.fn.map((n) => noteIndex(tr(plainText(n), st.termLang))).join(',');
        // 列標籤裡的統計名詞（例如 Student's t）；單一字母可能是變數名稱，不當成名詞
        if (c.col.type === 'text' && typeof v === 'string' && v.length > 2 && termId(v)) bc.term = termId(v);
        if (c.cell.f && c.cell.f & 8) bc.indent = true;
        if (c.cell.f && c.cell.f & 1) begins = true;
        out.push(bc);
      });
      body.push(out);
      groupStart.push(begins && body.length > 1);
      firstOfRow = false;
    }
  }

  const footnotes = notes.map((n, i) => `${String.fromCharCode(97 + (i % 26))} ${n}`);
  const general = t.notes.map((n) => sanitizeHtml(tr(n, st.termLang)));
  return {
    title: term(t.title),
    ...(termId(t.title) ? { titleTerm: termId(t.title) } : {}),
    head,
    body,
    groupStart,
    notes: [...general.map(translateNoteHtml(st.termLang)), ...footnotes.map((s) => sanitizeHtml(s))],
  };
}

function translateNoteHtml(lang: TermLang) {
  return (raw: string) => {
    // 含 HTML 的註解（例如 Hₐ μ<sub>男</sub>）先以純文字比對翻譯，比對不到再保留原樣
    const plain = plainText(raw);
    const t = tr(plain, lang);
    if (t !== plain && plain === raw) return tx('Note: {0}', t);
    if (/^Hₐ /.test(plain) && termLang(lang) !== 'en') return tx('Note: {0}', tx('Alternative hypothesis {0}', raw.replace('Measure 1 - Measure 2', tx('Measure 1 − Measure 2'))));
    return tx('Note: {0}', raw);
  };
}

/** 圖表標題：使用者改寫的優先，其次是變數標籤，再其次是翻譯後的原標題 */
export function imageCaption(image: { title: string; name: string }, st: FormatSettings, labels: Record<string, string>, captions?: Record<string, string>): string {
  const own = captions?.[image.title || image.name];
  if (own) return own;
  if (!image.title) return '';
  return st.showLabels && labels[image.title] ? labels[image.title] : tr(image.title, st.termLang);
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * 產生可貼進 Word 的 HTML 表格（APA 樣式：只有橫線、數值靠右）。
 * 樣式全部寫成行內 style，Word 與 Google 文件才會保留。
 */
export function tableToHtml(d: DisplayTable): string {
  const font = "font-family:'Times New Roman','PMingLiU','Noto Serif TC',serif;font-size:11pt;";
  const ncol = d.head[d.head.length - 1].length;
  const lines: string[] = [];
  lines.push(`<table style="border-collapse:collapse;${font}margin:8pt 0;">`);
  if (d.title) lines.push(`<caption style="text-align:left;font-style:italic;padding-bottom:4pt;${font}">${esc(d.title)}</caption>`);
  lines.push('<thead>');
  d.head.forEach((row, ri) => {
    const top = ri === 0 ? 'border-top:1.5pt solid #000;' : '';
    const bottom = ri === d.head.length - 1 ? 'border-bottom:0.75pt solid #000;' : '';
    lines.push(
      '<tr>' +
        row
          .map((h) => {
            const under = ri < d.head.length - 1 && h.text ? 'border-bottom:0.75pt solid #000;' : '';
            return `<th colspan="${h.colSpan}" style="${top}${bottom}${under}text-align:${h.align};font-weight:normal;padding:3pt 8pt;${font}">${esc(h.text)}</th>`;
          })
          .join('') +
        '</tr>',
    );
  });
  lines.push('</thead><tbody>');
  d.body.forEach((row, ri) => {
    const last = ri === d.body.length - 1 ? 'border-bottom:1.5pt solid #000;' : '';
    lines.push(
      '<tr>' +
        row
          .map(
            (c) =>
              `<td style="${last}text-align:${c.align};padding:2pt 8pt;${c.indent ? 'padding-left:20pt;' : ''}${font}">${esc(c.text)}${c.sup ? `<sup>${esc(c.sup)}</sup>` : ''}</td>`,
          )
          .join('') +
        '</tr>',
    );
  });
  lines.push('</tbody>');
  if (d.notes.length) {
    lines.push(
      `<tfoot><tr><td colspan="${ncol}" style="padding:3pt 8pt;font-size:10pt;${font}">${d.notes.join('<br>')}</td></tr></tfoot>`,
    );
  }
  lines.push('</table>');
  return lines.join('');
}

/** 純文字（以 Tab 分隔），貼到 Excel 或純文字編輯器用 */
export function tableToText(d: DisplayTable): string {
  const rows: string[] = [];
  if (d.title) rows.push(d.title);
  for (const h of d.head) rows.push(h.flatMap((c) => [c.text, ...Array(c.colSpan - 1).fill('')]).join('\t'));
  for (const r of d.body) rows.push(r.map((c) => c.text).join('\t'));
  for (const n of d.notes) rows.push(plainText(n));
  return rows.join('\n');
}
