// 建置自帶的 R 套件庫：把 jmv 及其相依套件裝進 webR，打包成單一 tar，
// 切成數個 gzip 分片放到 public/rlib/，瀏覽器啟動時下載並解開。
// 版本因此被鎖定在建置當下；升級 R 或套件時重跑本腳本並重跑全部測試。
//
//   node scripts/build-rlib.mjs            使用 .rlib/full.tar 快取（若存在）
//   node scripts/build-rlib.mjs --fresh    重新從 repo.r-wasm.org 下載安裝
//
// scripts/rlib-keep.json（由 `PU_RECORD_NS=1 npm test` 產生）存在時，只保留清單內的套件。
import { WebR } from 'webr';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, '.rlib');
const outDir = path.join(root, 'public', 'rlib');
const PACKAGES = ['jmv', 'svglite', 'haven'];
const PART = 8 * 1024 * 1024;
const fresh = process.argv.includes('--fresh');
const keepFile = path.join(root, 'scripts', 'rlib-keep.json');

fs.mkdirSync(cacheDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

const webR = new WebR();
await webR.init();
await webR.FS.mkdir('/mnt');
await webR.FS.mount('NODEFS', { root: cacheDir }, '/mnt');

const fullTar = path.join(cacheDir, 'full.tar');
if (fresh || !fs.existsSync(fullTar)) {
  console.log('安裝套件（約需數分鐘）…');
  await webR.evalRVoid(`
    dir.create('/home/web_user/rlib')
    webr::install(c(${PACKAGES.map((p) => `'${p}'`).join(',')}), lib = '/home/web_user/rlib', quiet = TRUE)
    for (p in list.files('/home/web_user/rlib'))
      for (d in c('help','html','doc','demo','tests','po','NEWS.md','NEWS','CITATION','include','libs/symbols.rds'))
        unlink(file.path('/home/web_user/rlib', p, d), recursive = TRUE)
    setwd('/home/web_user'); tar('/mnt/full.tar', 'rlib', compression = 'none')
  `);
} else {
  console.log('使用快取 .rlib/full.tar');
  await webR.evalRVoid(`setwd('/home/web_user'); untar('/mnt/full.tar', tar = 'internal')`);
}

let keep = null;
if (fs.existsSync(keepFile)) {
  keep = JSON.parse(fs.readFileSync(keepFile, 'utf8'));
  console.log(`依 rlib-keep.json 保留 ${keep.length} 個套件`);
}
const info = JSON.parse(
  await webR.evalRString(
    `
    lib <- '/home/web_user/rlib'
    .libPaths(c(lib, .libPaths()))
    keep <- jsonlite::fromJSON(keep_json)
    # 修補：vcdExtra 匯入 webshot2 -> chromote -> websocket，而 websocket 沒有 WebAssembly 版本，
    # 會讓 jmv::contTables 無法載入。webshot 只用於輸出網頁截圖，與統計計算無關，故移除該匯入。
    nsf <- file.path(lib, 'vcdExtra', 'Meta', 'nsInfo.rds')
    ns <- readRDS(nsf)
    ns$imports <- Filter(function(i) !identical(i[[1]], 'webshot2'), ns$imports)
    saveRDS(ns, nsf)
    if (length(keep)) for (p in setdiff(list.files(lib), keep)) unlink(file.path(lib, p), recursive = TRUE)
    ip <- installed.packages(lib.loc = lib)
    setwd('/home/web_user'); unlink('/mnt/rlib.tar'); tar('/mnt/rlib.tar', 'rlib', compression = 'none')
    as.character(jsonlite::toJSON(list(r = R.version.string, packages = as.list(setNames(ip[, 'Version'], ip[, 'Package']))), auto_unbox = TRUE))
  `,
    { env: { keep_json: JSON.stringify(keep ?? []) } },
  ),
);

const tar = fs.readFileSync(path.join(cacheDir, 'rlib.tar'));
const gz = zlib.gzipSync(tar, { level: 9 });
for (const f of fs.readdirSync(outDir)) fs.rmSync(path.join(outDir, f));
const parts = [];
for (let i = 0, n = 0; i < gz.length; i += PART, n++) {
  const name = `rlib.tar.gz.${String(n).padStart(2, '0')}`;
  fs.writeFileSync(path.join(outDir, name), gz.subarray(i, i + PART));
  parts.push(name);
}
fs.writeFileSync(
  path.join(outDir, 'manifest.json'),
  JSON.stringify({ built: new Date().toISOString(), bytes: gz.length, tarBytes: tar.length, parts, ...info }, null, 2),
);
console.log(`套件 ${Object.keys(info.packages).length} 個；tar ${(tar.length / 1e6).toFixed(1)} MB；gzip ${(gz.length / 1e6).toFixed(1)} MB，${parts.length} 個分片`);

process.exit(0);
