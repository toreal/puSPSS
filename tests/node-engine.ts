// 自動化測試用的計算引擎：與瀏覽器版共用 WebREngineBase，只差在套件庫的載入方式。
import fs from 'node:fs';
import path from 'node:path';
import { WebR } from 'webr';
import { WebREngineBase } from '../src/engine/webr-core';

const root = path.resolve(__dirname, '..');

export class NodeWebREngine extends WebREngineBase {
  protected async boot(): Promise<string> {
    const tar = path.join(root, '.rlib', 'rlib.tar');
    if (!fs.existsSync(tar)) throw new Error('找不到 .rlib/rlib.tar，請先執行 npm run build:rlib');
    this.webR = new WebR();
    await this.webR.init();
    await this.webR.FS.mkdir('/mnt');
    await this.webR.FS.mount('NODEFS', { root: path.join(root, '.rlib') }, '/mnt');
    await this.webR.evalRVoid(
      `setwd('/home/web_user'); untar('/mnt/rlib.tar', tar = 'internal'); .libPaths(c('/home/web_user/rlib', .libPaths()))`,
    );
    const dir = path.join(root, 'src', 'r');
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.R'))
      .sort()
      .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
      .join('\n');
  }

  /** 直接執行 R 程式碼並取回字串（測試用：以 R 內建函數計算基準值） */
  evalString(code: string): Promise<string> {
    return this.webR.evalRString(code);
  }

  async evalNumbers(code: string): Promise<number[]> {
    return JSON.parse(await this.webR.evalRString(`as.character(jsonlite::toJSON(as.numeric(${code}), digits = NA))`));
  }

  close() {
    this.webR.close();
  }
}
