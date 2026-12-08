// 瀏覽器內的計算引擎：webR + 自帶的 R 套件庫（public/rlib/）。
import { WebR } from 'webr';
import runtimeSource from '../r/runtime.R?raw';
import type { ProgressEvent } from './types';
import { WebREngineBase } from './webr-core';

interface Manifest {
  bytes: number;
  parts: string[];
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
    await ready;
    onProgress?.({ stage: 'unpack' });
    for (let i = 0; i < parts.length; i++) {
      await this.webR.FS.writeFile(`/tmp/rlib.part${String(i).padStart(2, '0')}`, parts[i]);
    }
    await this.webR.evalRVoid(`
      local({
        parts <- sort(list.files('/tmp', pattern = '^rlib\\\\.part', full.names = TRUE))
        out <- file('/tmp/rlib.tar.gz', 'wb')
        for (p in parts) { writeBin(readBin(p, 'raw', file.size(p)), out); unlink(p) }
        close(out)
        untar('/tmp/rlib.tar.gz', exdir = '/home/web_user', tar = 'internal')
        unlink('/tmp/rlib.tar.gz')
        .libPaths(c('/home/web_user/rlib', .libPaths()))
      })
    `);
    return runtimeSource;
  }
}
