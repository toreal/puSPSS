import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// base 用相對路徑，部署到 GitHub Pages 的子路徑（/puSPSS/）或任何靜態主機都能運作。
// 開發伺服器加上跨來源隔離標頭，webR 可使用 SharedArrayBuffer；
// 靜態主機沒有這些標頭時，webR 會自動改用 PostMessage 通道。
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// webR 把延後載入的基本套件（parallel 等）包成 .data.gz，由它自己解壓。
// Vite 的開發／預覽伺服器會替 .gz 檔加上 Content-Encoding: gzip，瀏覽器先解壓了一次，
// webR 再解壓就失敗（載入 psych 時出錯，t 檢定等分析無法計算）。這裡改成原樣送出，與 GitHub Pages 一致。
function rawGzip(): Plugin {
  const serve = (dir: string) => (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0]);
    if (!url.endsWith('.data.gz')) return next();
    const file = path.join(dir, path.normalize(url));
    if (!file.startsWith(dir + path.sep) || !fs.existsSync(file)) return next();
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Length', fs.statSync(file).size);
    for (const [k, v] of Object.entries(isolation)) res.setHeader(k, v);
    fs.createReadStream(file).pipe(res);
  };
  return {
    name: 'pustat-raw-gzip',
    configureServer(server) {
      server.middlewares.use(serve(path.resolve(server.config.root, 'public')));
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve(path.resolve(server.config.root, server.config.build.outDir)));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), rawGzip()],
  server: { headers: isolation },
  preview: { headers: isolation },
  build: { chunkSizeWarningLimit: 1500 },
});
