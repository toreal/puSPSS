// 整份結果匯出為真正的 Word 檔（.docx，Office Open XML）。
// 表格為 APA 樣式（只有橫線），圖表以 PNG 內嵌。docx 套件在按下匯出時才載入。
import { ANALYSIS_BY_ID, rSyntax } from '../analyses/defs';
import type { Block, Settings } from '../data/store';
import type { RItem } from '../engine/types';
import { imageCaption, plainText, toDisplay, type DisplayTable } from './format';
import { tr } from './i18n';
import { plot3dPng } from '../plot3d/registry';
import { svgToPng } from './svg';
import { enTitle, tx } from '../i18n';

type Docx = typeof import('docx');
type Child = InstanceType<Docx['Paragraph']> | InstanceType<Docx['Table']>;

const FONT = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: 'PMingLiU', cs: 'Times New Roman' };
const SIZE = 22; // 11 pt（單位為半點）

function tableNode(D: Docx, d: DisplayTable): Child[] {
  const none = { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const thick = { style: D.BorderStyle.SINGLE, size: 12, color: '000000' };
  const thin = { style: D.BorderStyle.SINGLE, size: 6, color: '000000' };
  const align = (a: string) => (a === 'right' ? D.AlignmentType.RIGHT : a === 'center' ? D.AlignmentType.CENTER : D.AlignmentType.LEFT);
  const cell = (text: string, a: string, borders: { top?: typeof thin; bottom?: typeof thin }, span = 1, sup?: string, indent = false) =>
    new D.TableCell({
      columnSpan: span,
      borders: { top: borders.top ?? none, bottom: borders.bottom ?? none, left: none, right: none },
      margins: { top: 40, bottom: 40, left: indent ? 320 : 120, right: 120 },
      children: [
        new D.Paragraph({
          alignment: align(a),
          children: [new D.TextRun({ text, font: FONT, size: SIZE }), ...(sup ? [new D.TextRun({ text: sup, font: FONT, size: SIZE, superScript: true })] : [])],
        }),
      ],
    });
  const rows: InstanceType<Docx['TableRow']>[] = [];
  d.head.forEach((row, ri) => {
    const lastHead = ri === d.head.length - 1;
    rows.push(
      new D.TableRow({
        tableHeader: true,
        children: row.map((h) => cell(h.text, h.align, { top: ri === 0 ? thick : undefined, bottom: lastHead || h.text ? thin : undefined }, h.colSpan)),
      }),
    );
  });
  d.body.forEach((row, ri) => {
    const last = ri === d.body.length - 1;
    rows.push(new D.TableRow({ children: row.map((c) => cell(c.text, c.align, { bottom: last ? thick : undefined }, 1, c.sup, c.indent)) }));
  });
  const out: Child[] = [];
  if (d.title) out.push(new D.Paragraph({ spacing: { before: 200, after: 80 }, children: [new D.TextRun({ text: d.title, italics: true, font: FONT, size: SIZE })] }));
  if (rows.length) {
    out.push(
      new D.Table({
        rows,
        borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
      }),
    );
  }
  for (const n of d.notes) out.push(new D.Paragraph({ children: [new D.TextRun({ text: plainText(n), font: FONT, size: 20 })] }));
  return out;
}

async function itemNodes(D: Docx, items: RItem[], st: Settings, labels: Record<string, string>, captions?: Record<string, string>): Promise<Child[]> {
  const out: Child[] = [];
  for (const it of items) {
    if (it.type === 'table') out.push(...tableNode(D, toDisplay(it, st, labels)));
    else if (it.type === 'group') {
      if (it.title) out.push(new D.Paragraph({ spacing: { before: 240, after: 80 }, children: [new D.TextRun({ text: tr(it.title, st.termLang), bold: true, font: FONT, size: 24 })] }));
      out.push(...(await itemNodes(D, it.items, st, labels, captions)));
    } else if (it.type === 'image') {
      const title = imageCaption(it, st, labels, captions);
      if (title) out.push(new D.Paragraph({ spacing: { before: 200, after: 40 }, children: [new D.TextRun({ text: title, italics: true, font: FONT, size: SIZE })] }));
      const png = new Uint8Array(await (await svgToPng(it.svg, it.width, it.height)).arrayBuffer());
      // 頁面可用寬度約 6 吋（432 pt）；超過時等比例縮小
      const k = Math.min(1, 560 / it.width);
      out.push(new D.Paragraph({ children: [new D.ImageRun({ type: 'png', data: png, transformation: { width: Math.round(it.width * k), height: Math.round(it.height * k) } })] }));
    } else if (it.type === 'plot3d') {
      if (it.title) out.push(new D.Paragraph({ spacing: { before: 200, after: 40 }, children: [new D.TextRun({ text: it.title, italics: true, font: FONT, size: SIZE })] }));
      const png = new Uint8Array(await (await plot3dPng(it)).arrayBuffer());
      const k = Math.min(1, 560 / it.width);
      out.push(new D.Paragraph({ children: [new D.ImageRun({ type: 'png', data: png, transformation: { width: Math.round(it.width * k), height: Math.round(it.height * k) } })] }));
    } else if (it.type === 'text') {
      for (const line of it.content.split('\n')) out.push(new D.Paragraph({ children: [new D.TextRun({ text: line, font: 'Consolas', size: 20 })] }));
    }
  }
  return out;
}

export async function reportDocx(blocks: Block[], st: Settings, labels: Record<string, string>, title: string): Promise<Blob> {
  const D = await import('docx');
  const children: Child[] = [new D.Paragraph({ spacing: { after: 200 }, children: [new D.TextRun({ text: title, bold: true, font: FONT, size: 32 })] })];
  for (const b of blocks) {
    if (b.kind === 'text') {
      for (const p of b.text.split(/\n{2,}/)) {
        if (!p.trim()) continue;
        const lines = p.split('\n');
        children.push(new D.Paragraph({ spacing: { after: 120 }, children: lines.map((l, i) => new D.TextRun({ text: l, font: FONT, size: SIZE, break: i ? 1 : 0 })) }));
      }
      continue;
    }
    const def = ANALYSIS_BY_ID[b.defId];
    if (!def || !b.result) continue;
    children.push(
      new D.Paragraph({
        spacing: { before: 360, after: 120 },
        children: [new D.TextRun({ text: tx(def.title), bold: true, font: FONT, size: 28 }), new D.TextRun({ text: `  ${enTitle(def)}`, font: FONT, size: SIZE, color: '555555' })],
      }),
    );
    if (!b.result.ok) {
      children.push(new D.Paragraph({ children: [new D.TextRun({ text: b.error?.message ?? tx('The analysis could not be completed'), color: 'AA0000', font: FONT, size: SIZE })] }));
      continue;
    }
    children.push(...(await itemNodes(D, b.result.items, st, labels, b.captions)));
    if (st.showSyntax) {
      const syn = rSyntax(def, b.options);
      if (syn) for (const line of syn.split('\n')) children.push(new D.Paragraph({ children: [new D.TextRun({ text: line, font: 'Consolas', size: 20 })] }));
    }
  }
  const doc = new D.Document({ title, sections: [{ children }] });
  return await D.Packer.toBlob(doc);
}
