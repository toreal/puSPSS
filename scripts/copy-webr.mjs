// 把 webR 執行環境（R.wasm 等）從 node_modules 複製到 public/webr/，部署後不依賴外部 CDN。
// 版本由 package-lock.json 鎖定。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'node_modules', 'webr', 'dist');
const out = path.join(root, 'public', 'webr');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ['R.js', 'R.wasm', 'libRblas.so', 'libRlapack.so', 'webr-worker.js']) fs.copyFileSync(path.join(src, f), path.join(out, f));
fs.cpSync(path.join(src, 'vfs'), path.join(out, 'vfs'), { recursive: true });
// 離線支援用的檔案清單：webR 平常只在用到時才下載 vfs/ 裡的檔案，Service Worker 依這份清單預先存好
const list = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else list.push(path.relative(out, full).split(path.sep).join('/'));
  }
};
walk(path.join(out, 'vfs'));
fs.writeFileSync(path.join(out, 'offline-files.json'), JSON.stringify(list.sort()));
console.log(`已複製 webR 執行環境到 public/webr/（vfs ${list.length} 個檔案）`);
