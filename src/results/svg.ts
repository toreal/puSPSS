import { tx } from '../i18n';
// R (svglite) 產生的 SVG 後處理與轉檔。前端只負責顯示與匯出，不重繪圖表。

// svglite 的屬性用單引號包住，所以字型名稱必須用雙引號
const FONT_STACK = `font-family: "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", "Heiti TC", "Noto Sans", Arial, sans-serif;`;

/**
 * svglite 在 R 端沒有中文字型的字寬資訊，會輸出過窄的 textLength 把中文字擠在一起。
 * 這裡移除 textLength，並把字型換成含繁體中文的字型堆疊，由瀏覽器排字。
 */
export function fixSvg(svg: string): string {
  return svg
    .replace(/\s+textLength='[^']*'/g, '')
    .replace(/\s+lengthAdjust='[^']*'/g, '')
    .replace(/font-family:\s*[^;]+;/g, FONT_STACK);
}

/** 以 <img> 顯示 SVG：圖中即使夾帶 script 也不會執行（專案檔可能來自他人） */
export function svgDataUrl(svg: string): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(fixSvg(svg));
}

export async function svgToPng(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const img = new Image();
  img.src = svgDataUrl(svg);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(tx('Could not create PNG')))), 'image/png'));
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}
