// 整份結果匯出為 HTML 或 Word。
import { ANALYSIS_BY_ID, rSyntax } from '../analyses/defs';
import type { Block, Settings } from '../data/store';
import type { RItem } from '../engine/types';
import { imageCaption, tableToHtml, toDisplay } from './format';
import { tr } from './i18n';
import { plot3dPng } from '../plot3d/registry';
import { blobToDataUrl, fixSvg, svgToPng } from './svg';
import { enTitle, tx } from '../i18n';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function itemsHtml(items: RItem[], st: Settings, labels: Record<string, string>, png: boolean, depth: number, captions?: Record<string, string>): Promise<string> {
  const out: string[] = [];
  for (const it of items) {
    if (it.type === 'table') out.push(tableToHtml(toDisplay(it, st, labels)));
    else if (it.type === 'group') {
      if (it.title) out.push(`<h${Math.min(6, depth)} style="font-size:12pt;margin:12pt 0 4pt;">${esc(tr(it.title, st.termLang))}</h${Math.min(6, depth)}>`);
      out.push(await itemsHtml(it.items, st, labels, png, depth + 1, captions));
    } else if (it.type === 'image') {
      const cap = imageCaption(it, st, labels, captions);
      const title = cap ? `<p style="font-style:italic;margin:8pt 0 2pt;">${esc(cap)}</p>` : '';
      if (png) {
        const url = await blobToDataUrl(await svgToPng(it.svg, it.width, it.height));
        out.push(`${title}<p><img src="${url}" width="${it.width}" height="${it.height}" alt="${esc(it.title || tx('Plots'))}"></p>`);
      } else {
        out.push(`${title}<div>${fixSvg(it.svg).replace(/<\?xml[^>]*\?>/, '')}</div>`);
      }
    } else if (it.type === 'plot3d') {
      // 3D 圖只能匯出成目前視角的靜態圖片
      const title = it.title ? `<p style="font-style:italic;margin:8pt 0 2pt;">${esc(it.title)}</p>` : '';
      const url = await blobToDataUrl(await plot3dPng(it));
      out.push(`${title}<p><img src="${url}" width="${it.width}" height="${it.height}" alt="${esc(it.title || tx('Plots'))}"></p>`);
    } else if (it.type === 'text') out.push(`<pre style="font-family:Consolas,monospace;font-size:10pt;">${esc(it.content)}</pre>`);
  }
  return out.join('\n');
}

export async function reportHtml(blocks: Block[], st: Settings, labels: Record<string, string>, title: string, mode: 'html' | 'word'): Promise<string> {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.kind === 'text') {
      if (b.text.trim()) parts.push(b.text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join(''));
      continue;
    }
    const def = ANALYSIS_BY_ID[b.defId];
    if (!def || !b.result) continue;
    parts.push(`<h2 style="font-size:14pt;margin:18pt 0 6pt;">${esc(tx(def.title))} <span style="font-weight:normal;color:#555;font-size:11pt;">${esc(enTitle(def))}</span></h2>`);
    if (!b.result.ok) {
      parts.push(`<p style="color:#a00;">${esc(b.error?.message ?? tx('The analysis could not be completed'))}</p>`);
      continue;
    }
    parts.push(await itemsHtml(b.result.items, st, labels, mode === 'word', 3, b.captions));
    if (st.showSyntax) {
      const syn = rSyntax(def, b.options);
      if (syn) parts.push(`<pre style="font-family:Consolas,monospace;font-size:10pt;background:#f4f4f4;padding:6pt;">${esc(syn)}</pre>`);
    }
  }
  const body = `<h1 style="font-size:16pt;">${esc(title)}</h1>\n${parts.join('\n')}`;
  const style = "body{font-family:'Times New Roman','PMingLiU','Noto Serif TC',serif;font-size:11pt;line-height:1.5;max-width:800px;margin:24px auto;padding:0 16px;}";
  if (mode === 'word') {
    return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(title)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]--><style>${style}</style></head><body>${body}</body></html>`;
  }
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${style}</style></head><body>${body}</body></html>`;
}
