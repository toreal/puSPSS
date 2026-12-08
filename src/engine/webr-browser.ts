// 瀏覽器內的計算引擎：webR + 自帶的 R 套件庫（public/rlib/）。
import { WebR } from 'webr';
import runtimeSource from '../r/runtime.R?raw';
import type { ProgressEvent } from './types';
import { WebREngineBase } from './webr-core';

interface Manifest {
  bytes: number;
  parts: string[];
  metadata: string;
  r: string;
  packages: Record<string, string>;
}

export class BrowserWebREngine extends WebREngineBase {
  manifest: Manifest | null = null;

  protected async boot(onProgress?: (p: ProgressEvent) => void): Promise<string> {
    const base = new URL('.', document.baseURI).href;
    onProgress?.({ stage: 'runtime' });
    this.webR = new WebR({ baseUrl: base + 'webr/' });
    const ready = this.webR.init();

    const manifest = (await (await fetch(base + 'rlib/manifest.json', { cache: 'no-cache' })).json()) as Manifest;
    this.manifest = manifest;
    let loaded = 0;
    onProgress?.({ stage: 'packages', loaded, total: manifest.bytes });
    const parts = await Promise.all(
      manifest.parts.map(async (name) => {
        const res = await fetch(`${base}rlib/${name}`);
        if (!res.ok || !res.body) throw new Error(`無法下載 R 套件庫（${name}：HTTP ${res.status}）`);
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          size += value.length;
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
      }),
    );
    onProgress?.({ stage: 'unpack' });
    const metadata = await (await fetch(`${base}rlib/${manifest.metadata}`, { cache: 'no-cache' })).json();
    // 以瀏覽器原生的 gzip 解壓，得到檔案系統映像（Blob），再由 webR 以 WORKERFS 掛載。
    // 檔案內容在 R 讀取時才從 Blob 取出，不需要先解開成上萬個檔案。
    const stream = new Blob(parts as BlobPart[]).stream().pipeThrough(new DecompressionStream('gzip'));
    const blob = await new Response(stream).blob();
    await ready;
    await this.webR.FS.mkdir('/home/web_user/rlib');
    await this.webR.FS.mount('WORKERFS', { packages: [{ metadata, blob }] }, '/home/web_user/rlib');
    await this.webR.evalRVoid(`.libPaths(c('/home/web_user/rlib', .libPaths()))`);
    return runtimeSource;
  }
}
