// webR 實作的共用核心：瀏覽器與 Node（自動化測試）共用同一份 R 呼叫邏輯。
import type { WebR } from 'webr';
import type {
  ChartSpec,
  ComputeEngine,
  DataOp,
  DataOpResult,
  EngineInfo,
  EngineVarMeta,
  ProgressEvent,
  RunRequest,
  RunResult,
  SavData,
  SyncPayload,
} from './types';

export abstract class WebREngineBase implements ComputeEngine {
  protected webR!: WebR;
  private queue: Promise<unknown> = Promise.resolve();

  /** 啟動 webR、掛上 R 套件庫，回傳 runtime.R 原始碼 */
  protected abstract boot(onProgress?: (p: ProgressEvent) => void): Promise<string>;

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async str(code: string, env: Record<string, unknown> = {}): Promise<string> {
    return this.webR.evalRString(code, { env: env as never });
  }

  private async void(code: string, env: Record<string, unknown> = {}): Promise<void> {
    await this.webR.evalRVoid(code, { env: env as never });
  }

  init(onProgress?: (p: ProgressEvent) => void): Promise<EngineInfo> {
    return this.enqueue(async () => {
      const runtime = await this.boot(onProgress);
      onProgress?.({ stage: 'init' });
      await this.void('eval(parse(text = src), envir = globalenv())', { src: runtime });
      const info = JSON.parse(await this.str('pu_init()')) as EngineInfo;
      onProgress?.({ stage: 'ready' });
      return info;
    });
  }

  sync(payload: SyncPayload): Promise<void> {
    return this.enqueue(async () => {
      for (const c of payload.changed) {
        // 全為 null 的陣列無法推斷型別，補一個型別提示交給 R 端處理
        await this.void('pu_set_col(id, if (is.list(x)) unlist(lapply(x, function(e) if (is.null(e)) NA else e)) else x)', {
          id: c.id,
          x: c.values,
        });
      }
      await this.void('pu_drop_cols(ids)', { ids: JSON.stringify(payload.ids) });
      await this.void('pu_set_meta(meta)', { meta: JSON.stringify({ vars: payload.vars }) });
      if (payload.filter) await this.void('pu_set_filter(f)', { f: payload.filter });
      else await this.void('pu_set_filter(NULL)');
      await this.void('pu_set_case_opts(o)', { o: JSON.stringify({ split: payload.split ?? [], weight: payload.weight ?? null, splitMode: payload.splitMode ?? 'separate' }) });
    });
  }

  setLang(dict: Record<string, string> | null): Promise<void> {
    return this.enqueue(() => (dict ? this.void('pu_set_tx(d)', { d: JSON.stringify(dict) }) : this.void('pu_set_tx(NULL)')));
  }

  run(req: RunRequest): Promise<RunResult> {
    return this.enqueue(async () => {
      try {
        return JSON.parse(await this.str('pu_run(req)', { req: JSON.stringify(req) })) as RunResult;
      } catch (e) {
        return { ok: false, error: String((e as Error).message ?? e) };
      }
    });
  }

  chart(spec: ChartSpec): Promise<RunResult> {
    return this.enqueue(async () => {
      try {
        return JSON.parse(await this.str('pu_chart(spec)', { spec: JSON.stringify(spec) })) as RunResult;
      } catch (e) {
        return { ok: false, error: String((e as Error).message ?? e) };
      }
    });
  }

  dataOp(op: DataOp): Promise<DataOpResult> {
    return this.enqueue(async () => {
      try {
        return JSON.parse(await this.str('pu_data_op(op)', { op: JSON.stringify(op) })) as DataOpResult;
      } catch (e) {
        return { ok: false, error: String((e as Error).message ?? e) };
      }
    });
  }

  readSav(bytes: Uint8Array): Promise<SavData> {
    return this.enqueue(async () => {
      await this.webR.FS.writeFile('/tmp/pu_in.sav', bytes);
      const json = await this.str('pu_read_sav("/tmp/pu_in.sav")');
      await this.void('unlink("/tmp/pu_in.sav")');
      return JSON.parse(json) as SavData;
    });
  }

  writeSav(vars: EngineVarMeta[]): Promise<Uint8Array> {
    return this.enqueue(async () => {
      await this.void('pu_write_sav(meta, "/tmp/pu_out.sav")', { meta: JSON.stringify({ vars }) });
      const bytes = await this.webR.FS.readFile('/tmp/pu_out.sav');
      await this.void('unlink("/tmp/pu_out.sav")');
      return bytes;
    });
  }
}
