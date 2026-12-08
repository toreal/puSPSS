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
console.log('已複製 webR 執行環境到 public/webr/');
