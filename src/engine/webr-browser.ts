// 瀏覽器內的計算引擎：webR + 自帶的 R 套件庫（public/rlib/）。
import { WebR } from 'webr';
// R 端的程式依主題拆成多個檔案，依檔名順序接成一份
const runtimeParts = import.meta.glob('../r/*.R', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const runtimeSource = Object.keys(runtimeParts)
  .sort()
  .map((k) => runtimeParts[k])
  .join('\n');
import type { ProgressEvent } from './types';
import { WebREngineBase } from './webr-core';
import { tx } from '../i18n';

interface Manifest {
  built?: string;
  bytes: number;
  parts: string[];
  metadata: string;
  r: string;
  packages: Record<string, string>;
}

/**
 * 下載失敗時重試。套件庫約 55 MB、分成數段同時下載，連線不穩時任何一段中斷都會讓整個引擎啟動失敗，
 * 所以每一段各自重試，最後仍失敗才回報，並指出是哪一個檔案。
 */
/** 下載失敗（已是給使用者看的訊息，不需再包一層說明） */
class DownloadError extends Error {}

async function retry<T>(name: string, task: () => Promise<T>, attempts = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, 800 * 2 ** (i - 1)));
    try {
      return await task();
    } catch (e) {
      last = e;
    }
  }
  if (last instanceof DownloadError) throw last;
  throw new DownloadError(tx('Could not download the R package library ({0}): the connection was lost after {1} retries.', name, attempts - 1) + tx('Check your network connection and reload the page; save the project file before reloading.'));
}

export class BrowserWebREngine extends WebREngineBase {
  manifest: Manifest | null = null;

  protected async boot(onProgress?: (p: ProgressEvent) => void): Promise<string> {
    const base = new URL('.', document.baseURI).href;
    onProgress?.({ stage: 'runtime' });
    this.webR = new WebR({ baseUrl: base + 'webr/' });
    const ready = this.webR.init();

    const manifest = (await retry('manifest.json', async () => (await fetch(base + 'rlib/manifest.json', { cache: 'no-cache' })).json())) as Manifest;
    this.manifest = manifest;
    // 套件庫重建後檔名不變，瀏覽器快取裡可能留著舊版的某幾段；新舊混在一起會解壓失敗。
    // 所以網址帶上建置時間當版本，並核對總位元組數；仍然不對時略過快取重新下載一次。
    const ver = `?v=${encodeURIComponent(manifest.built ?? String(manifest.bytes))}`;
    let loaded = 0;
    const download = (cache: RequestCache) => {
      loaded = 0;
      onProgress?.({ stage: 'packages', loaded, total: manifest.bytes });
      return Promise.all(
      manifest.parts.map((name) => {
        // 這一段已經算進進度的位元組數；重試時要先扣回來
        let mine = 0;
        return retry(name, async () => {
          loaded -= mine;
          mine = 0;
          const res = await fetch(`${base}rlib/${name}${ver}`, { cache });
          if (!res.ok || !res.body) throw new DownloadError(tx('Could not download the R package library ({0}: HTTP {1})', name, res.status));
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let size = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            size += value.length;
            mine += value.length;
            loaded += value.length;
            onProgress?.({ stage: 'packages', loaded, total: manifest.bytes });
          }
          const buf = new Uint8Array(size);
          let off = 0;
          for (const c of chunks) {
            buf.set(c, off);
            off += c.length;
          }
          return buf;
        });
      }),
      );
    };
    // 以瀏覽器原生的 gzip 解壓，得到檔案系統映像（Blob），再由 webR 以 WORKERFS 掛載。
    // 檔案內容在 R 讀取時才從 Blob 取出，不需要先解開成上萬個檔案。
    const unpack = async (parts: Uint8Array[]) => {
      const size = parts.reduce((n, p) => n + p.length, 0);
      if (size !== manifest.bytes) throw new Error(tx('size mismatch (expected {0} bytes, got {1})', manifest.bytes, size));
      onProgress?.({ stage: 'unpack' });
      // 不用 new Response(stream).blob()：Chrome 會把來自串流的大型 Blob 寫到磁碟，
      // 磁碟空間不足時直接失敗（錯誤訊息還是「Failed to fetch」）。改成自己讀出解壓後的區塊，在記憶體中組成 Blob。
      const source = new ReadableStream<Uint8Array>({
        start(c) {
          for (const p of parts) c.enqueue(p);
          c.close();
        },
      });
      const chunks: Uint8Array[] = [];
      try {
        const reader = (source as ReadableStream<BufferSource>).pipeThrough(new DecompressionStream('gzip')).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
      } catch {
        throw new Error(tx('corrupt content'));
      }
      const image = new Blob(chunks as BlobPart[]);
      try {
        // 確認 Blob 真的讀得到（瀏覽器儲存空間不足時，建立不會報錯，讀取才會失敗）
        await image.slice(-16).arrayBuffer();
      } catch {
        throw new Error(tx('the browser could not store the unpacked library temporarily; the computer may be low on disk space'));
      }
      return image;
    };
    let blob: Blob;
    try {
      blob = await unpack(await download('default'));
    } catch (e) {
      if (e instanceof DownloadError) throw e;
      try {
        blob = await unpack(await download('reload'));
      } catch (e2) {
        const why = String((e2 as Error)?.message ?? e2);
        if (e2 instanceof DownloadError) throw e2;
        throw new Error(tx('The R package library was downloaded but could not be unpacked ({0}). The browser may have cached an incomplete file: clear the cache for this site and reload the page; save the project file before reloading.', why));
      }
    }
    const metadata = await retry(manifest.metadata, async () => (await fetch(`${base}rlib/${manifest.metadata}${ver}`, { cache: 'no-cache' })).json());
    await ready;
    await this.webR.FS.mkdir('/home/web_user/rlib');
    await this.webR.FS.mount('WORKERFS', { packages: [{ metadata, blob }] }, '/home/web_user/rlib');
    await this.webR.evalRVoid(`.libPaths(c('/home/web_user/rlib', .libPaths()))`);
    return runtimeSource;
  }
}
